'use strict';

/**
 * services/chaniTools.js
 *
 * Strictly read-only, period-isolated database retrieval and deterministic analytics
 * tools used by the CHANI administrative AI agent.
 *
 * Security & Integrity Guarantees:
 * - Zero mutations: only read queries (.find / .findOne / .countDocuments / .exists).
 * - Strict field projections: never retrieves passwordHash, OTPs, or tokens.
 * - Validated period scope: resolves academicYear & semester against AcademicYear & AcademicYearSemester.
 * - Deterministic arithmetic: all workload totals, capacities, remaining/excess hours,
 *   utilization %, and classifications use authoritative FWMS formulas.
 */

const mongoose = require('mongoose');
const Faculty = require('../models/Faculty');
const Workload = require('../models/Workload');
const Course = require('../models/Course');
const CourseAllocation = require('../models/CourseAllocation');
const FacultyCapacity = require('../models/FacultyCapacity');
const Submission = require('../models/Submission');
const FacultyPreference = require('../models/FacultyPreference');
const Designation = require('../models/Designation');
const AcademicYear = require('../models/AcademicYear');
const AcademicYearSemester = require('../models/AcademicYearSemester');
const HistoricalSnapshot = require('../models/HistoricalSnapshot');
const Setting = require('../models/Setting');
const { ADMIN_EMPLOYEE_IDS } = require('../config/adminConfig');
const {
  getDesignationsFromDb,
  getDefaultCapacity,
  resolveEffectiveCategory,
  resolveAllowMainFaculty,
} = require('../utils/designationUtils');
const { normalizeYear } = require('../utils/courseUtils');
const { buildFacultyDateFilter, getSemesterPeriodDates } = require('../utils/academicPeriodUtils');
const { getChaniConfig } = require('../config/chaniConfig');
const { wrapReadOnlyModel, withQueryTimeout } = require('./chaniReadOnlyDb');

const MAX_LIMIT = 100;
const DAY_ORDER = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

const normalizeScope = (scope = {}) => ({
  departments: Array.isArray(scope?.departments)
    ? scope.departments.map(d => sanitizeTextParam(d, 40)).filter(Boolean)
    : [],
  programs: Array.isArray(scope?.programs)
    ? scope.programs.map(p => sanitizeTextParam(p, 50)).filter(Boolean)
    : [],
  includeRestrictedPii: Boolean(scope?.includeRestrictedPii && getChaniConfig().allowRestrictedPii),
});

const isDepartmentAllowed = (scope, dept = '') => {
  if (!scope?.departments?.length) return true;
  const target = String(dept || '').trim().toLowerCase();
  if (!target) return false;
  return scope.departments.some(d => d.toLowerCase() === target);
};

const isProgramAllowed = (scope, prog = '') => {
  if (!scope?.programs?.length) return true;
  const target = String(prog || 'B.Tech').trim().toLowerCase();
  return scope.programs.some(p => p.toLowerCase() === target);
};

const escapeRegex = (val = '') => String(val || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const sanitizeTextParam = (val, maxLen = 120) => {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[${}]/g, '')
    .trim()
    .slice(0, maxLen);
};

const clampLimit = (val, fallback = 25) => {
  const n = Number.parseInt(val, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(MAX_LIMIT, n);
};

const normalizeSem = (val) => {
  const upper = String(val || '').trim().toUpperCase();
  if (upper === 'ODD' || upper === 'EVEN') return upper;
  return '';
};

const normalizeAcademicYearInput = (raw = '') => {
  const clean = sanitizeTextParam(raw, 40);
  if (!clean) return '';
  // Accept formats like "2026-27", "2026–27", "2026-2027"
  const mShort = clean.match(/^(\d{4})\s*[-–/]\s*(\d{2})$/);
  if (mShort) {
    const start = Number(mShort[1]);
    const endSuffix = Number(mShort[2]);
    const century = Math.floor(start / 100) * 100;
    return `${start}-${century + endSuffix}`;
  }
  const mLong = clean.match(/^(\d{4})\s*[-–/]\s*(\d{4})$/);
  if (mLong) {
    return `${mLong[1]}-${mLong[2]}`;
  }
  return clean;
};

/**
 * Resolve and validate academic year and semester strictly against MongoDB records.
 */
const resolveValidatedPeriod = async ({ academicYear, academicYearId, semester, scope } = {}) => {
  const allYears = await withQueryTimeout(wrapReadOnlyModel(AcademicYear).find().sort({ startDate: -1, name: -1 }).lean());
  if (!allYears || allYears.length === 0) {
    throw Object.assign(new Error('No academic years are configured in the database.'), { status: 400, code: 'MISSING_ACADEMIC_YEAR' });
  }

  let yearDoc = null;
  if (academicYearId && mongoose.Types.ObjectId.isValid(String(academicYearId))) {
    yearDoc = allYears.find(y => String(y._id) === String(academicYearId)) || null;
  }

  if (!yearDoc && academicYear) {
    const normalized = normalizeAcademicYearInput(academicYear);
    const rawTrimmed = sanitizeTextParam(academicYear, 40);
    yearDoc = allYears.find(y =>
      String(y.name).trim().toLowerCase() === normalized.toLowerCase() ||
      String(y.name).trim().toLowerCase() === rawTrimmed.toLowerCase()
    ) || null;
    if (!yearDoc) {
      throw Object.assign(new Error(`Academic year "${rawTrimmed}" was not found in the system.`), {
        status: 400,
        code: 'INVALID_ACADEMIC_YEAR',
      });
    }
  }

  if (!yearDoc) {
    yearDoc = allYears.find(y => y.isCurrent && y.status === 'ACTIVE')
      || allYears.find(y => y.isCurrent)
      || allYears.find(y => y.status === 'ACTIVE')
      || allYears[0];
  }

  const semesters = await withQueryTimeout(wrapReadOnlyModel(AcademicYearSemester).find({ academicYearId: yearDoc._id }).lean());
  const reqSem = normalizeSem(semester);
  let semDoc = null;

  if (semester && !reqSem) {
    throw Object.assign(new Error(`Invalid semester "${sanitizeTextParam(semester, 20)}". Expected ODD or EVEN.`), {
      status: 400,
      code: 'INVALID_SEMESTER',
    });
  }

  if (reqSem) {
    semDoc = semesters.find(s => String(s.semesterType).toUpperCase() === reqSem) || null;
    if (!semDoc && semesters.length > 0) {
      throw Object.assign(new Error(`Semester ${reqSem} does not exist for academic year ${yearDoc.name}.`), {
        status: 400,
        code: 'INVALID_SEMESTER',
      });
    }
  } else {
    semDoc = semesters.find(s => s.isCurrent || s.status === 'ACTIVE') || semesters[0] || null;
  }

  const resolvedSemester = semDoc?.semesterType || reqSem || 'ODD';
  const periodDates = getSemesterPeriodDates({
    academicYear: yearDoc,
    semesterType: resolvedSemester,
    academicYearSemester: semDoc,
  });

  const periodFilter = semDoc?._id
    ? {
        $or: [
          { academicYearSemesterId: semDoc._id },
          { academicYear: yearDoc.name, semester: resolvedSemester },
        ],
      }
    : { academicYear: yearDoc.name, semester: resolvedSemester };

  return {
    academicYearId: String(yearDoc._id),
    academicYear: yearDoc.name,
    yearStatus: yearDoc.status,
    isCurrentYear: Boolean(yearDoc.isCurrent),
    semesterId: semDoc?._id ? String(semDoc._id) : null,
    semester: resolvedSemester,
    semesterStatus: semDoc?.status || 'ACTIVE',
    formEnabled: Boolean(semDoc?.formEnabled),
    editEnabled: Boolean(semDoc?.editEnabled),
    periodDates,
    periodStart: periodDates.periodStart,
    periodEnd: periodDates.periodEnd,
    periodFilter,
    scope: normalizeScope(scope),
    label: `${yearDoc.name} (${resolvedSemester === 'ODD' ? 'Odd' : 'Even'} Semester)`,
  };
};

const classifyWorkload = (assignedHours, targetCapacity) => {
  if (assignedHours <= 0) {
    return { status: 'Unassigned', color: 'grey' };
  }
  if (assignedHours > targetCapacity) {
    return { status: 'Overloaded', color: 'red' };
  }
  if (targetCapacity > 0 && assignedHours === targetCapacity) {
    return { status: 'Balanced', color: 'green' };
  }
  return { status: 'Underloaded', color: 'blue' };
};

const computeEffectiveHours = (w) => {
  const role = String(w.facultyRole || 'Main Faculty').trim();
  const isTa = role === 'TA';
  const L = isTa ? 0 : Number(w.manualL !== undefined && w.manualL !== null ? w.manualL : (w.fixedL || 0));
  const T = Number(w.manualT !== undefined && w.manualT !== null ? w.manualT : (w.fixedT || 0));
  const P = Number(w.manualP !== undefined && w.manualP !== null ? w.manualP : (w.fixedP || 0));
  return { L, T, P, total: L + T + P, role };
};

/**
 * Load active period workloads, capacities, and faculty in parallel (no N+1 queries).
 */
const loadPeriodFacultyDataset = async (period, { department = '', includeAdminIds = false } = {}) => {
  const cfg = getChaniConfig();
  const scope = normalizeScope(period.scope);
  const hiddenIds = includeAdminIds ? [] : ADMIN_EMPLOYEE_IDS;
  const facultyMatch = {
    isDeleted: { $ne: true },
    ...(hiddenIds.length > 0 ? { empId: { $nin: hiddenIds } } : {}),
  };

  const deptClean = sanitizeTextParam(department, 60);
  if (deptClean) {
    if (!isDepartmentAllowed(scope, deptClean)) {
      return { rows: [], desigDocs: [] };
    }
    facultyMatch.department = new RegExp(`^${escapeRegex(deptClean)}$`, 'i');
  } else if (scope.departments.length > 0) {
    facultyMatch.department = { $in: scope.departments.map(d => new RegExp(`^${escapeRegex(d)}$`, 'i')) };
  }

  const dateClauses = buildFacultyDateFilter(period.periodStart, period.periodEnd);
  if (dateClauses.length > 0) {
    facultyMatch.$and = dateClauses;
  }

  const [facultyDocs, rawWorkloadDocs, capDocs, desigDocs, submissionDocs] = await Promise.all([
    withQueryTimeout(
      wrapReadOnlyModel(Faculty).find(facultyMatch)
        .select('slNo empId name department cluster designation designationId mobile email capacity status joiningDate relievingDate updatedAt')
        .sort({ slNo: 1, name: 1 })
        .lean(),
      cfg.queryTimeoutMs
    ),
    withQueryTimeout(
      wrapReadOnlyModel(Workload).find({
        ...period.periodFilter,
        isDeleted: { $ne: true },
        allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
      })
        .select('empId courseId courseType subjectCode subjectName shortName program year section C facultyRole fixedL fixedT fixedP manualL manualT manualP isVisible allocationRow scheduleSlots academicYear semester updatedAt')
        .lean(),
      cfg.queryTimeoutMs
    ),
    withQueryTimeout(
      wrapReadOnlyModel(FacultyCapacity).find({
        academicYear: period.academicYear,
        semester: period.semester,
      })
        .select('empId capacity allocated remaining workloadPercentage status')
        .lean(),
      cfg.queryTimeoutMs
    ),
    getDesignationsFromDb(),
    withQueryTimeout(
      wrapReadOnlyModel(Submission).find({
        ...period.periodFilter,
        isDeleted: { $ne: true },
      })
        .select('empId prefs semester academicYear createdAt updatedAt')
        .lean(),
      cfg.queryTimeoutMs
    ),
  ]);

  const workloadDocs = rawWorkloadDocs.filter(w => isProgramAllowed(scope, w.program || 'B.Tech'));
  const filteredFacultyDocs = facultyDocs.filter(f => isDepartmentAllowed(scope, f.department || ''));

  // Deduplicate faculty records cleanly by empId
  const facById = new Map();
  for (const f of filteredFacultyDocs) {
    const id = String(f.empId || '').trim();
    if (!id) continue;
    const prev = facById.get(id);
    if (!prev || (f.updatedAt && (!prev.updatedAt || new Date(f.updatedAt) > new Date(prev.updatedAt)))) {
      facById.set(id, f);
    }
  }

  const capByEmp = new Map(capDocs.map(c => [String(c.empId).trim(), c]));
  const desigMap = new Map(desigDocs.map(d => [String(d.name || '').trim().toLowerCase(), d]));
  const subByEmp = new Map(submissionDocs.map(s => [String(s.empId).trim(), s]));

  const wlByEmp = new Map();
  for (const w of workloadDocs) {
    const id = String(w.empId || '').trim();
    if (!id) continue;
    if (!wlByEmp.has(id)) wlByEmp.set(id, []);
    wlByEmp.get(id).push(w);
  }

  const rows = [];
  for (const [empId, f] of facById.entries()) {
    const desigDoc = desigMap.get(String(f.designation || '').trim().toLowerCase()) || null;
    const defaultCap = (desigDoc && typeof desigDoc.defaultCapacity === 'number' && desigDoc.defaultCapacity > 0)
      ? desigDoc.defaultCapacity
      : getDefaultCapacity(f.designation);
    const capDoc = capByEmp.get(empId);
    const targetCapacity = Number(capDoc?.capacity ?? f.capacity ?? defaultCap);
    const myWorkloads = wlByEmp.get(empId) || [];

    let theoryHours = 0;
    let tutorialHours = 0;
    let labHours = 0;
    const courseKeys = new Set();
    const sectionKeys = new Set();

    const allocations = myWorkloads.map(w => {
      const hrs = computeEffectiveHours(w);
      theoryHours += hrs.L;
      tutorialHours += hrs.T;
      labHours += hrs.P;
      if (w.subjectCode || w.courseId) {
        courseKeys.add(`${w.courseId || 0}_${w.subjectCode || w.subjectName}`);
      }
      if (w.year || w.section) {
        sectionKeys.add(`${w.year || ''}-${w.section || ''}`);
      }
      return {
        id: String(w._id),
        courseId: Number(w.courseId || 0),
        courseCode: w.subjectCode || 'Not available',
        courseName: w.subjectName || 'Not available',
        shortName: w.shortName || '',
        courseType: w.courseType || 'Other',
        program: w.program || 'B.Tech',
        academicYear: w.academicYear || period.academicYear,
        semester: w.semester || period.semester,
        studentYear: w.year || 'Not available',
        section: w.section || 'Not available',
        facultyRole: hrs.role,
        theoryHours: hrs.L,
        tutorialHours: hrs.T,
        labHours: hrs.P,
        totalHours: hrs.total,
        isVisible: Boolean(w.isVisible),
        scheduleSlots: Array.isArray(w.scheduleSlots) ? w.scheduleSlots : [],
      };
    });

    const assignedHours = theoryHours + tutorialHours + labHours;
    const remainingHours = Math.max(targetCapacity - assignedHours, 0);
    const excessHours = Math.max(assignedHours - targetCapacity, 0);
    const utilizationPercent = targetCapacity > 0
      ? Math.round((assignedHours / targetCapacity) * 10000) / 100
      : (assignedHours > 0 ? 100 : 0);
    const cls = classifyWorkload(assignedHours, targetCapacity);

    rows.push({
      empId,
      name: f.name || 'Not available',
      designation: f.designation || 'Not available',
      designationCategory: resolveEffectiveCategory(desigDoc, f.designation),
      allowMainFaculty: resolveAllowMainFaculty(desigDoc, f.designation),
      department: f.department || 'Not available',
      cluster: f.cluster || 'Not available',
      email: f.email || 'Not available',
      mobile: scope.includeRestrictedPii ? (f.mobile || 'Not available') : 'Restricted',
      employmentStatus: f.relievingDate && new Date(f.relievingDate) < new Date() ? 'Relieved' : (f.status || 'Active'),
      joiningDate: f.joiningDate || null,
      relievingDate: f.relievingDate || null,
      profilePicture: f.profilePicture || null,
      targetCapacity,
      assignedHours,
      remainingHours,
      excessHours,
      netRemaining: targetCapacity - assignedHours,
      theoryHours,
      tutorialHours,
      labHours,
      courseCount: courseKeys.size,
      sectionCount: sectionKeys.size,
      assignmentCount: allocations.length,
      utilizationPercent,
      status: cls.status,
      statusColor: cls.color,
      hasSubmission: subByEmp.has(empId),
      submissionPrefsCount: (subByEmp.get(empId)?.prefs || []).length,
      allocations,
    });
  }

  return { rows, desigDocs };
};

// ─────────────────────────────────────────────────────────────────────────────
// 17 Read-Only CHANI Agent Tools
// ─────────────────────────────────────────────────────────────────────────────

const searchFaculty = async ({ query = '', department = '', designation = '', course = '', section = '', limit = 15 } = {}, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const qClean = sanitizeTextParam(query, 100);
  const deptClean = sanitizeTextParam(department, 60);
  const desigClean = sanitizeTextParam(designation, 80);
  const courseClean = sanitizeTextParam(course, 100);
  const sectionClean = sanitizeTextParam(section, 30);
  const maxResults = clampLimit(limit, 15);

  const { rows } = await loadPeriodFacultyDataset(period, { department: deptClean, includeAdminIds: Boolean(qClean && /^\d+$/.test(qClean)) });

  let filtered = rows;
  if (desigClean) {
    const desigRe = new RegExp(escapeRegex(desigClean), 'i');
    filtered = filtered.filter(r => desigRe.test(r.designation));
  }
  if (courseClean) {
    const crsRe = new RegExp(escapeRegex(courseClean), 'i');
    filtered = filtered.filter(r =>
      r.allocations.some(a => crsRe.test(a.courseName) || crsRe.test(a.courseCode) || crsRe.test(a.shortName))
    );
  }
  if (sectionClean) {
    const secCleanUpper = sectionClean.toUpperCase();
    filtered = filtered.filter(r =>
      r.allocations.some(a => String(a.section).toUpperCase() === secCleanUpper || `${a.studentYear}-${a.section}`.toUpperCase() === secCleanUpper)
    );
  }

  if (qClean) {
    const qLower = qClean.toLowerCase();
    const stripTitle = (name) => String(name || '').replace(/^(prof\.?|dr\.?|mr\.?|mrs\.?|ms\.?)\s+/i, '').trim().toLowerCase();
    const scored = [];

    for (const r of filtered) {
      const empLower = String(r.empId).toLowerCase();
      const nameLower = String(r.name).toLowerCase();
      const baseNameLower = stripTitle(r.name);
      const tokens = qLower.split(/\s+/).filter(Boolean);

      let score = 0;
      if (empLower === qLower) score = 1000;
      else if (empLower.startsWith(qLower)) score = 700;
      else if (nameLower === qLower || baseNameLower === qLower) score = 900;
      else if (nameLower.startsWith(qLower) || baseNameLower.startsWith(qLower)) score = 600;
      else if (nameLower.includes(qLower)) score = 450;
      else if (tokens.length > 1 && tokens.every(t => nameLower.includes(t))) score = 380;
      else if (r.department.toLowerCase().includes(qLower) || r.designation.toLowerCase().includes(qLower)) score = 200;
      else if (r.allocations.some(a => a.courseName.toLowerCase().includes(qLower) || a.courseCode.toLowerCase().includes(qLower))) score = 180;

      if (score > 0) scored.push({ row: r, score });
    }
    scored.sort((a, b) => b.score - a.score || a.row.name.localeCompare(b.row.name));
    filtered = scored.map(s => ({ ...s.row, matchScore: s.score }));
  }

  const exactMatch = filtered.find(r => r.matchScore >= 900) || null;
  const totalCount = filtered.length;
  const matches = filtered.slice(0, maxResults).map(r => ({
    empId: r.empId,
    name: r.name,
    designation: r.designation,
    department: r.department,
    targetCapacity: r.targetCapacity,
    assignedHours: r.assignedHours,
    remainingHours: r.remainingHours,
    utilizationPercent: r.utilizationPercent,
    status: r.status,
    statusColor: r.statusColor,
    courseCount: r.courseCount,
    matchScore: r.matchScore || 0,
  }));

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    totalCount,
    exactMatchEmpId: exactMatch ? exactMatch.empId : (totalCount === 1 ? matches[0].empId : null),
    matches,
  };
};

const resolveSingleFacultyByIdOrThrow = async (empId, scope = {}) => {
  const cleanId = sanitizeTextParam(empId, 40);
  if (!cleanId) {
    throw Object.assign(new Error('Employee ID is required.'), { status: 400 });
  }
  const faculty = await withQueryTimeout(
    wrapReadOnlyModel(Faculty).findOne({ empId: cleanId, isDeleted: { $ne: true } })
      .select('slNo empId name department cluster designation mobile email capacity status joiningDate relievingDate')
      .lean()
  );
  if (!faculty || !isDepartmentAllowed(normalizeScope(scope), faculty.department || '')) {
    throw Object.assign(new Error('No matching authorized faculty record found.'), { status: 404 });
  }
  return faculty;
};

const getFacultyProfile = async ({ empId }, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const scope = normalizeScope(period.scope);
  await resolveSingleFacultyByIdOrThrow(empId, scope);
  const { rows } = await loadPeriodFacultyDataset(period, { includeAdminIds: true });
  const row = rows.find(r => r.empId === String(empId).trim());
  if (!row) {
    const f = await resolveSingleFacultyByIdOrThrow(empId, scope);
    return {
      period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
      profile: {
        empId: f.empId,
        name: f.name || 'Not available',
        designation: f.designation || 'Not available',
        department: f.department || 'Not available',
        cluster: f.cluster || 'Not available',
        email: f.email || 'Not available',
        mobile: scope.includeRestrictedPii ? (f.mobile || 'Not available') : 'Restricted',
        employmentStatus: f.relievingDate && new Date(f.relievingDate) < new Date() ? 'Relieved' : (f.status || 'Active'),
        joiningDate: f.joiningDate || null,
        relievingDate: f.relievingDate || null,
        profilePicture: f.profilePicture || null,
        note: 'Not active within the selected academic period date range.',
      },
    };
  }
  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    profile: {
      empId: row.empId,
      name: row.name,
      designation: row.designation,
      department: row.department,
      cluster: row.cluster,
      email: row.email,
      mobile: row.mobile,
      employmentStatus: row.employmentStatus,
      joiningDate: row.joiningDate,
      relievingDate: row.relievingDate,
      profilePicture: row.profilePicture,
      allowMainFaculty: row.allowMainFaculty,
    },
  };
};

const getFacultyWorkload = async ({ empId }, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const f = await resolveSingleFacultyByIdOrThrow(empId, period.scope);
  const { rows } = await loadPeriodFacultyDataset(period, { includeAdminIds: true });
  const row = rows.find(r => r.empId === f.empId);
  if (!row) {
    const defaultCap = Number(f.capacity || getDefaultCapacity(f.designation));
    return {
      period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
      workload: {
        empId: f.empId,
        name: f.name,
        targetCapacity: defaultCap,
        assignedHours: 0,
        remainingHours: defaultCap,
        excessHours: 0,
        theoryHours: 0,
        tutorialHours: 0,
        labHours: 0,
        administrativeWorkload: 'Not available',
        courseCount: 0,
        sectionCount: 0,
        utilizationPercent: 0,
        status: 'Unassigned',
        statusColor: 'grey',
      },
    };
  }
  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    workload: {
      empId: row.empId,
      name: row.name,
      targetCapacity: row.targetCapacity,
      assignedHours: row.assignedHours,
      remainingHours: row.remainingHours,
      excessHours: row.excessHours,
      theoryHours: row.theoryHours,
      tutorialHours: row.tutorialHours,
      labHours: row.labHours,
      administrativeWorkload: 'Not available',
      courseCount: row.courseCount,
      sectionCount: row.sectionCount,
      utilizationPercent: row.utilizationPercent,
      status: row.status,
      statusColor: row.statusColor,
    },
  };
};

const getFacultyCourseAllocations = async ({ empId }, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const scope = normalizeScope(period.scope);
  const f = await resolveSingleFacultyByIdOrThrow(empId, scope);
  const rawWorkloads = await withQueryTimeout(
    wrapReadOnlyModel(Workload).find({
      empId: f.empId,
      ...period.periodFilter,
      isDeleted: { $ne: true },
      allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
    })
      .select('courseId courseType subjectCode subjectName shortName program year section C facultyRole fixedL fixedT fixedP manualL manualT manualP isVisible allocationStatus academicYear semester')
      .sort({ year: 1, section: 1, subjectCode: 1 })
      .lean()
  );
  const workloads = rawWorkloads.filter(w => isProgramAllowed(scope, w.program || 'B.Tech'));

  const allocations = workloads.map(w => {
    const hrs = computeEffectiveHours(w);
    return {
      id: String(w._id),
      courseId: Number(w.courseId || 0),
      courseCode: w.subjectCode || 'Not available',
      courseName: w.subjectName || 'Not available',
      shortName: w.shortName || '',
      courseType: w.courseType || 'Other',
      program: w.program || 'B.Tech',
      academicYear: w.academicYear || period.academicYear,
      semester: w.semester || period.semester,
      studentYear: w.year || 'Not available',
      section: w.section || 'Not available',
      facultyRole: hrs.role,
      theoryHours: hrs.L,
      tutorialHours: hrs.T,
      labHours: hrs.P,
      totalHours: hrs.total,
      approvalStatus: w.isVisible ? 'Published / Visible' : 'Draft / Hidden',
      allocationStatus: w.allocationStatus || 'ALLOCATED',
    };
  });

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    empId: f.empId,
    count: allocations.length,
    allocations,
  };
};

const getFacultyTimetable = async ({ empId }, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const f = await resolveSingleFacultyByIdOrThrow(empId, period.scope);
  const workloads = await withQueryTimeout(
    wrapReadOnlyModel(Workload).find({
      empId: f.empId,
      ...period.periodFilter,
      isDeleted: { $ne: true },
      allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
    })
      .select('subjectCode subjectName year section facultyRole scheduleSlots manualL manualT manualP fixedL fixedT fixedP')
      .lean()
  );

  const dayMap = new Map(DAY_ORDER.map(d => [d, []]));
  let totalSlots = 0;

  for (const w of workloads) {
    const slots = Array.isArray(w.scheduleSlots) ? w.scheduleSlots : [];
    for (const s of slots) {
      if (!s?.day) continue;
      const dayKey = String(s.day).trim().toUpperCase();
      if (!dayMap.has(dayKey)) dayMap.set(dayKey, []);
      dayMap.get(dayKey).push({
        day: dayKey,
        period: String(s.period || 'Not specified'),
        courseCode: w.subjectCode || 'Not available',
        courseName: w.subjectName || 'Not available',
        studentYear: w.year || '',
        section: w.section || '',
        facultyRole: w.facultyRole || 'Main Faculty',
      });
      totalSlots += 1;
    }
  }

  const dayWise = [];
  for (const [day, entries] of dayMap.entries()) {
    if (entries.length > 0) {
      dayWise.push({
        day,
        slotCount: entries.length,
        entries: entries.sort((a, b) => String(a.period).localeCompare(String(b.period), undefined, { numeric: true })),
      });
    }
  }

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    empId: f.empId,
    hasRecordedTimetable: totalSlots > 0,
    totalScheduledSlots: totalSlots,
    dayWise,
    message: totalSlots === 0
      ? `No day-wise timetable schedule slots have been recorded in the database for ${f.name} (${period.label}).`
      : `Found ${totalSlots} scheduled timetable slot(s).`,
  };
};

const getFacultyPreferences = async ({ empId }, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const f = await resolveSingleFacultyByIdOrThrow(empId, period.scope);

  const [submission, prefDoc] = await Promise.all([
    withQueryTimeout(
      wrapReadOnlyModel(Submission).findOne({
        empId: f.empId,
        ...period.periodFilter,
        isDeleted: { $ne: true },
      })
        .select('prefs semester academicYear createdAt updatedAt')
        .lean()
    ),
    withQueryTimeout(
      wrapReadOnlyModel(FacultyPreference).findOne({ empId: f.empId })
        .select('preferredCourseIds isSubmitted submittedAt notes')
        .lean()
    ),
  ]);

  const prefIds = (submission?.prefs && submission.prefs.length > 0)
    ? submission.prefs
    : (prefDoc?.preferredCourseIds || []);

  let courseDetails = [];
  if (prefIds.length > 0) {
    const courses = await Course.find({
      courseId: { $in: prefIds.map(Number) },
      isDeleted: { $ne: true },
    })
      .select('courseId subjectCode subjectName shortName program year courseType L T P C')
      .lean();
    const courseById = new Map(courses.map(c => [Number(c.courseId), c]));
    courseDetails = prefIds.map((cid, idx) => {
      const c = courseById.get(Number(cid));
      return {
        rank: idx + 1,
        courseId: Number(cid),
        subjectCode: c?.subjectCode || `ID:${cid}`,
        subjectName: c?.subjectName || 'Course record unavailable',
        shortName: c?.shortName || '',
        program: c?.program || '',
        year: c?.year || '',
        courseType: c?.courseType || '',
      };
    });
  }

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    empId: f.empId,
    submitted: Boolean(submission),
    submittedAt: submission?.createdAt || prefDoc?.submittedAt || null,
    notes: prefDoc?.notes || '',
    preferences: courseDetails,
  };
};

const getFacultySubmissionStatus = async ({ empId = '' } = {}, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const { rows } = await loadPeriodFacultyDataset(period);

  if (empId) {
    const target = rows.find(r => r.empId === String(empId).trim());
    if (!target) {
      await resolveSingleFacultyByIdOrThrow(empId, period.scope);
    }
    const sub = await withQueryTimeout(
      wrapReadOnlyModel(Submission).findOne({
        empId: String(empId).trim(),
        ...period.periodFilter,
        isDeleted: { $ne: true },
      }).select('createdAt updatedAt prefs').lean()
    );

    return {
      period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
      formEnabled: period.formEnabled,
      editEnabled: period.editEnabled,
      semesterStatus: period.semesterStatus,
      empId: String(empId).trim(),
      hasSubmitted: Boolean(sub),
      submittedAt: sub?.createdAt || null,
      preferenceCount: (sub?.prefs || []).length,
    };
  }

  const submitted = rows.filter(r => r.hasSubmission);
  const pending = rows.filter(r => !r.hasSubmission);

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    formEnabled: period.formEnabled,
    editEnabled: period.editEnabled,
    semesterStatus: period.semesterStatus,
    totalFaculty: rows.length,
    submittedCount: submitted.length,
    pendingCount: pending.length,
    pendingFaculty: pending.slice(0, MAX_LIMIT).map(r => ({
      empId: r.empId,
      name: r.name,
      designation: r.designation,
      department: r.department,
      assignedHours: r.assignedHours,
      targetCapacity: r.targetCapacity,
    })),
  };
};

const getDepartmentWorkloadSummary = async ({ department = '' } = {}, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const { rows } = await loadPeriodFacultyDataset(period, { department });

  const totals = rows.reduce((acc, r) => {
    acc.totalFaculty += 1;
    acc.totalTargetCapacity += r.targetCapacity;
    acc.totalAssignedHours += r.assignedHours;
    acc.totalRemainingHours += r.remainingHours;
    acc.totalExcessHours += r.excessHours;
    acc.totalTheoryHours += r.theoryHours;
    acc.totalTutorialHours += r.tutorialHours;
    acc.totalLabHours += r.labHours;
    if (r.status === 'Overloaded') acc.overloadedCount += 1;
    else if (r.status === 'Balanced') acc.balancedCount += 1;
    else if (r.status === 'Underloaded') acc.underloadedCount += 1;
    else acc.unassignedCount += 1;
    return acc;
  }, {
    totalFaculty: 0,
    totalTargetCapacity: 0,
    totalAssignedHours: 0,
    totalRemainingHours: 0,
    totalExcessHours: 0,
    totalTheoryHours: 0,
    totalTutorialHours: 0,
    totalLabHours: 0,
    overloadedCount: 0,
    balancedCount: 0,
    underloadedCount: 0,
    unassignedCount: 0,
  });

  const utilizationPercent = totals.totalTargetCapacity > 0
    ? Math.round((totals.totalAssignedHours / totals.totalTargetCapacity) * 10000) / 100
    : 0;

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    department: department || 'All Departments',
    ...totals,
    utilizationPercent,
  };
};

const getOverloadedFaculty = async ({ department = '', limit = 50 } = {}, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const { rows } = await loadPeriodFacultyDataset(period, { department });
  const overloaded = rows
    .filter(r => r.status === 'Overloaded')
    .sort((a, b) => b.excessHours - a.excessHours || b.utilizationPercent - a.utilizationPercent);

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    count: overloaded.length,
    faculty: overloaded.slice(0, clampLimit(limit, 50)),
  };
};

const getUnderloadedFaculty = async ({ department = '', minRemainingHours = 0, includeUnassigned = false, sortLowest = false, limit = 50 } = {}, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const { rows } = await loadPeriodFacultyDataset(period, { department });
  const minRem = Number(minRemainingHours || 0);

  let list = rows.filter(r => {
    if (r.assignedHours > r.targetCapacity) return false;
    if (!includeUnassigned && r.assignedHours === 0) return false;
    if (minRem > 0) return r.remainingHours > minRem;
    return r.assignedHours < r.targetCapacity;
  });

  list = sortLowest
    ? list.sort((a, b) => a.assignedHours - b.assignedHours || b.remainingHours - a.remainingHours)
    : list.sort((a, b) => b.remainingHours - a.remainingHours || a.utilizationPercent - b.utilizationPercent);

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    count: list.length,
    faculty: list.slice(0, clampLimit(limit, 50)),
  };
};

const getUnassignedFaculty = async ({ department = '', limit = 50 } = {}, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const { rows } = await loadPeriodFacultyDataset(period, { department });
  const unassigned = rows.filter(r => r.assignedHours === 0);

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    count: unassigned.length,
    faculty: unassigned.slice(0, clampLimit(limit, 50)),
  };
};

const getPendingAllocations = async ({ limit = 50 } = {}, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const scope = normalizeScope(period.scope);

  const [rawCourses, rawWorkloads, rawAllocations, settingDoc] = await Promise.all([
    withQueryTimeout(wrapReadOnlyModel(Course).find({
      ...period.periodFilter,
      isDeleted: { $ne: true },
    })
      .select('courseId subjectCode subjectName shortName program year courseType L T P allowedSections')
      .lean()),
    withQueryTimeout(wrapReadOnlyModel(Workload).find({
      ...period.periodFilter,
      isDeleted: { $ne: true },
      allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
      facultyRole: 'Main Faculty',
    })
      .select('courseId program year section')
      .lean()),
    withQueryTimeout(wrapReadOnlyModel(CourseAllocation).find({
      ...period.periodFilter,
      isDeleted: { $ne: true },
    })
      .select('courseId program year section lectureSlot lectureSlots')
      .lean()),
    withQueryTimeout(wrapReadOnlyModel(Setting).findOne({ key: `sections_config_${period.academicYear}_${period.semester}` }).lean()),
  ]);

  const courses = rawCourses.filter(c => isProgramAllowed(scope, c.program || 'B.Tech'));
  const workloads = rawWorkloads.filter(w => isProgramAllowed(scope, w.program || 'B.Tech'));
  const allocations = rawAllocations.filter(a => isProgramAllowed(scope, a.program || 'B.Tech'));

  const fallbackSetting = settingDoc || await Setting.findOne({ key: 'sections_config' }).lean();
  let sectionsConfig = { I: [], II: [], III: [], IV: [], 'M.Tech_I': ['1'], 'M.Tech_II': ['1'] };
  if (fallbackSetting?.value) {
    try { sectionsConfig = JSON.parse(fallbackSetting.value); } catch {}
  }

  const allocatedSectionsByCourse = new Map();
  for (const w of workloads) {
    const cid = Number(w.courseId || 0);
    if (!cid) continue;
    if (!allocatedSectionsByCourse.has(cid)) allocatedSectionsByCourse.set(cid, new Set());
    allocatedSectionsByCourse.get(cid).add(String(w.section || '').trim());
  }
  for (const a of allocations) {
    const hasMain = Boolean(a.lectureSlots?.[0]?.empId || a.lectureSlot?.empId);
    if (!hasMain) continue;
    const cid = Number(a.courseId || 0);
    if (!allocatedSectionsByCourse.has(cid)) allocatedSectionsByCourse.set(cid, new Set());
    allocatedSectionsByCourse.get(cid).add(String(a.section || '').trim());
  }

  const pendingCourses = [];
  for (const c of courses) {
    const cid = Number(c.courseId);
    const yr = normalizeYear(c.year || 'I');
    const prog = String(c.program || 'B.Tech').trim();
    const key = (prog && prog !== 'B.Tech' && !yr.startsWith(`${prog}_`)) ? `${prog}_${yr}` : yr;
    const configuredSections = (Array.isArray(c.allowedSections) && c.allowedSections.length > 0)
      ? c.allowedSections
      : (sectionsConfig[key] || sectionsConfig[yr] || []);

    const allocatedSet = allocatedSectionsByCourse.get(cid) || new Set();
    const unallocatedSections = configuredSections.filter(s => !allocatedSet.has(String(s).trim()));

    if (allocatedSet.size === 0 || unallocatedSections.length > 0) {
      pendingCourses.push({
        courseId: cid,
        subjectCode: c.subjectCode,
        subjectName: c.subjectName,
        program: prog,
        year: yr,
        courseType: c.courseType,
        allocatedCount: allocatedSet.size,
        expectedSections: configuredSections.length,
        unallocatedSections: unallocatedSections.slice(0, 20),
        completelyUnallocated: allocatedSet.size === 0,
      });
    }
  }

  const sorted = pendingCourses.sort((a, b) => Number(b.completelyUnallocated) - Number(a.completelyUnallocated) || b.unallocatedSections.length - a.unallocatedSections.length);

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    totalCourses: courses.length,
    completelyUnallocatedCount: sorted.filter(c => c.completelyUnallocated).length,
    partiallyAllocatedCount: sorted.filter(c => !c.completelyUnallocated).length,
    pendingCourses: sorted.slice(0, clampLimit(limit, 50)),
  };
};

const getCourseFacultyMapping = async ({ course = '', limit = 40 } = {}, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const scope = normalizeScope(period.scope);
  const queryClean = sanitizeTextParam(course, 100);
  const re = queryClean ? new RegExp(escapeRegex(queryClean), 'i') : null;

  const filter = {
    ...period.periodFilter,
    isDeleted: { $ne: true },
    allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
  };
  if (re) {
    filter.$or = [
      { subjectCode: re },
      { subjectName: re },
      { shortName: re },
    ];
  }

  const rawWorkloads = await withQueryTimeout(
    wrapReadOnlyModel(Workload).find(filter)
      .select('empId empName designation department courseId subjectCode subjectName shortName courseType program year section facultyRole manualL manualT manualP fixedL fixedT fixedP')
      .sort({ subjectCode: 1, year: 1, section: 1 })
      .limit(clampLimit(limit, 40) * 3)
      .lean()
  );
  const workloads = rawWorkloads.filter(w =>
    isProgramAllowed(scope, w.program || 'B.Tech') &&
    (!w.department || isDepartmentAllowed(scope, w.department))
  );

  const grouped = new Map();
  for (const w of workloads) {
    const key = `${w.courseId || 0}_${w.subjectCode}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        courseId: Number(w.courseId || 0),
        subjectCode: w.subjectCode || 'Not available',
        subjectName: w.subjectName || 'Not available',
        shortName: w.shortName || '',
        courseType: w.courseType || 'Other',
        program: w.program || 'B.Tech',
        year: w.year || '',
        assignments: [],
      });
    }
    const hrs = computeEffectiveHours(w);
    grouped.get(key).assignments.push({
      empId: w.empId,
      empName: w.empName || w.empId,
      designation: w.designation || 'Not available',
      section: w.section || '',
      facultyRole: hrs.role,
      theoryHours: hrs.L,
      tutorialHours: hrs.T,
      labHours: hrs.P,
      totalHours: hrs.total,
    });
  }

  const courses = Array.from(grouped.values()).slice(0, clampLimit(limit, 40));
  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    query: queryClean || 'All',
    courseCount: courses.length,
    courses,
  };
};

const compareFacultyWorkload = async ({ empId, compareType = 'semester', targetAcademicYear = '' } = {}, periodArg = {}) => {
  const basePeriod = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const f = await resolveSingleFacultyByIdOrThrow(empId, basePeriod.scope);

  let periodA;
  let periodB;

  if (compareType === 'year' && targetAcademicYear) {
    periodA = await resolveValidatedPeriod({ academicYear: targetAcademicYear, semester: basePeriod.semester, scope: basePeriod.scope });
    periodB = basePeriod;
  } else {
    periodA = await resolveValidatedPeriod({ academicYear: basePeriod.academicYear, semester: 'ODD', scope: basePeriod.scope });
    periodB = await resolveValidatedPeriod({ academicYear: basePeriod.academicYear, semester: 'EVEN', scope: basePeriod.scope });
  }

  const [wlA, wlB, allocA, allocB] = await Promise.all([
    getFacultyWorkload({ empId: f.empId }, periodA),
    getFacultyWorkload({ empId: f.empId }, periodB),
    getFacultyCourseAllocations({ empId: f.empId }, periodA),
    getFacultyCourseAllocations({ empId: f.empId }, periodB),
  ]);

  const a = wlA.workload;
  const b = wlB.workload;

  return {
    empId: f.empId,
    name: f.name,
    designation: f.designation,
    department: f.department,
    compareType,
    periodA: {
      label: periodA.label,
      academicYear: periodA.academicYear,
      semester: periodA.semester,
      ...a,
      allocations: allocA.allocations,
    },
    periodB: {
      label: periodB.label,
      academicYear: periodB.academicYear,
      semester: periodB.semester,
      ...b,
      allocations: allocB.allocations,
    },
    deltaAssignedHours: b.assignedHours - a.assignedHours,
    deltaUtilizationPercent: Math.round((b.utilizationPercent - a.utilizationPercent) * 100) / 100,
  };
};

const getAcademicYearSummary = async ({ academicYear = '' } = {}, periodArg = {}) => {
  const years = await AcademicYear.find().sort({ startDate: -1 }).lean();
  const semesters = await AcademicYearSemester.find().lean();

  const items = years.map(y => ({
    academicYear: y.name,
    status: y.status,
    isCurrent: Boolean(y.isCurrent),
    startDate: y.startDate || null,
    endDate: y.endDate || null,
    semesters: semesters
      .filter(s => String(s.academicYearId) === String(y._id))
      .map(s => ({
        semester: s.semesterType,
        status: s.status,
        formEnabled: Boolean(s.formEnabled),
        editEnabled: Boolean(s.editEnabled),
      })),
  }));

  const targetName = normalizeAcademicYearInput(academicYear || periodArg.academicYear || '');
  let snapshots = [];
  if (targetName) {
    snapshots = await HistoricalSnapshot.find({ academicYear: targetName })
      .select('academicYear semester snapshotType stats createdAt')
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();
  }

  return {
    totalYears: items.length,
    academicYears: items,
    recentSnapshots: snapshots,
  };
};

const getSemesterSummary = async ({ academicYear = '' } = {}, periodArg = {}) => {
  const basePeriod = academicYear
    ? await resolveValidatedPeriod({ academicYear, scope: periodArg.scope })
    : (periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg));

  const [oddPeriod, evenPeriod] = await Promise.all([
    resolveValidatedPeriod({ academicYear: basePeriod.academicYear, semester: 'ODD', scope: basePeriod.scope }),
    resolveValidatedPeriod({ academicYear: basePeriod.academicYear, semester: 'EVEN', scope: basePeriod.scope }),
  ]);

  const [oddSummary, evenSummary] = await Promise.all([
    getDepartmentWorkloadSummary({}, oddPeriod),
    getDepartmentWorkloadSummary({}, evenPeriod),
  ]);

  return {
    academicYear: basePeriod.academicYear,
    odd: oddSummary,
    even: evenSummary,
    deltaAssignedHours: evenSummary.totalAssignedHours - oddSummary.totalAssignedHours,
  };
};

const getWorkloadDistribution = async ({ department = '', sortBy = 'designation' } = {}, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const { rows, desigDocs } = await loadPeriodFacultyDataset(period, { department });

  const orderMap = new Map(desigDocs.map((d, idx) => [String(d.name || '').trim().toLowerCase(), d.order ?? idx]));
  const byDesignation = new Map();

  for (const r of rows) {
    const key = String(r.designation || 'Other').trim();
    if (!byDesignation.has(key)) {
      byDesignation.set(key, {
        designation: key,
        facultyCount: 0,
        totalCapacity: 0,
        totalAssigned: 0,
        theoryHours: 0,
        tutorialHours: 0,
        labHours: 0,
        overloadedCount: 0,
        balancedCount: 0,
        underloadedCount: 0,
        unassignedCount: 0,
      });
    }
    const bucket = byDesignation.get(key);
    bucket.facultyCount += 1;
    bucket.totalCapacity += r.targetCapacity;
    bucket.totalAssigned += r.assignedHours;
    bucket.theoryHours += r.theoryHours;
    bucket.tutorialHours += r.tutorialHours;
    bucket.labHours += r.labHours;
    if (r.status === 'Overloaded') bucket.overloadedCount += 1;
    else if (r.status === 'Balanced') bucket.balancedCount += 1;
    else if (r.status === 'Underloaded') bucket.underloadedCount += 1;
    else bucket.unassignedCount += 1;
  }

  const designations = Array.from(byDesignation.values())
    .map(d => ({
      ...d,
      utilizationPercent: d.totalCapacity > 0 ? Math.round((d.totalAssigned / d.totalCapacity) * 10000) / 100 : 0,
    }))
    .sort((a, b) => (orderMap.get(a.designation.toLowerCase()) ?? 999) - (orderMap.get(b.designation.toLowerCase()) ?? 999));

  const topLabFaculty = [...rows]
    .filter(r => r.labHours > 0)
    .sort((a, b) => b.labHours - a.labHours || b.assignedHours - a.assignedHours)
    .slice(0, 15)
    .map(r => ({
      empId: r.empId,
      name: r.name,
      designation: r.designation,
      department: r.department,
      labHours: r.labHours,
      assignedHours: r.assignedHours,
      targetCapacity: r.targetCapacity,
      utilizationPercent: r.utilizationPercent,
      status: r.status,
      statusColor: r.statusColor,
    }));

  const overloaded = rows.filter(r => r.status === 'Overloaded');
  const unassignedOrVeryLow = rows.filter(r => r.assignedHours === 0 || r.remainingHours >= 6);

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    sortBy,
    designations,
    topLabFaculty,
    imbalanceSummary: {
      overloadedCount: overloaded.length,
      totalExcessHours: overloaded.reduce((s, r) => s + r.excessHours, 0),
      underutilizedOrZeroCount: unassignedOrVeryLow.length,
      totalSpareCapacityHours: unassignedOrVeryLow.reduce((s, r) => s + r.remainingHours, 0),
    },
  };
};

/**
 * Full single-employee bundle used on exact match or card selection.
 */
const getFacultyFullBundle = async ({ empId }, periodArg = {}) => {
  const period = periodArg.academicYear ? periodArg : await resolveValidatedPeriod(periodArg);
  const [profileRes, workloadRes, allocRes, timetableRes, prefRes, subStatusRes] = await Promise.all([
    getFacultyProfile({ empId }, period),
    getFacultyWorkload({ empId }, period),
    getFacultyCourseAllocations({ empId }, period),
    getFacultyTimetable({ empId }, period),
    getFacultyPreferences({ empId }, period),
    getFacultySubmissionStatus({ empId }, period),
  ]);

  const allocs = allocRes.allocations || [];
  const assignedPrograms = Array.from(new Set(allocs.map(a => a.program).filter(Boolean)));
  const assignedStudentYears = Array.from(new Set(allocs.map(a => a.studentYear).filter(Boolean)));
  const assignedSections = Array.from(new Set(allocs.map(a => `${a.studentYear}-${a.section}`).filter(Boolean)));

  return {
    period: { academicYear: period.academicYear, semester: period.semester, label: period.label },
    profile: {
      ...profileRes.profile,
      assignedPrograms,
      assignedStudentYears,
      assignedSections,
    },
    workload: workloadRes.workload,
    allocations: allocs,
    timetable: timetableRes,
    preferences: prefRes,
    submissionStatus: subStatusRes,
  };
};

const coreToolsBridge = {
  resolveValidatedPeriod,
  loadPeriodFacultyDataset,
  normalizeAcademicYearInput,
};
const academicTools = require('./chaniAcademicTools');

const wrapAcad = (fn) => (args = {}, periodArg = {}) => fn(args, periodArg, coreToolsBridge);

const TOOL_REGISTRY = {
  searchFaculty,
  getFacultyProfile,
  getFacultyWorkload,
  getFacultyCourseAllocations,
  getFacultyTimetable,
  getFacultyPreferences,
  getFacultySubmissionStatus,
  getDepartmentWorkloadSummary,
  getOverloadedFaculty,
  getUnderloadedFaculty,
  getUnassignedFaculty,
  getPendingAllocations,
  getCourseFacultyMapping,
  compareFacultyWorkload,
  getAcademicYearSummary,
  getSemesterSummary,
  getWorkloadDistribution,
  getFacultyFullBundle,
  // Academic Intelligence Cross-Module Tools
  getAcademicYearDetails: wrapAcad(academicTools.getAcademicYearDetails),
  compareAcademicYears: wrapAcad(academicTools.compareAcademicYears),
  getPrograms: wrapAcad(academicTools.getPrograms),
  getProgramDetails: wrapAcad(academicTools.getPrograms),
  getYearDetails: wrapAcad(academicTools.getYearDetails),
  getYearWorkloadSummary: wrapAcad(academicTools.getYearDetails),
  getSectionDetails: wrapAcad(academicTools.getSectionDetails),
  getSectionAllocations: wrapAcad(academicTools.getSectionDetails),
  compareSections: wrapAcad(academicTools.compareSections),
  searchCourses: wrapAcad(academicTools.searchCourses),
  getCourseDetails: wrapAcad(academicTools.searchCourses),
  getUnallocatedCourses: (args = {}, periodArg = {}) => academicTools.searchCourses({ ...args, onlyUnallocated: true }, periodArg, coreToolsBridge),
  queryFacultyCrossModule: wrapAcad(academicTools.queryFacultyCrossModule),
  getAvailableFacultyByCapacity: (args = {}, periodArg = {}) => academicTools.queryFacultyCrossModule(args, periodArg, coreToolsBridge),
  getFacultyRecommendations: wrapAcad(academicTools.getFacultyRecommendations),
  getAllocationCoverage: wrapAcad(academicTools.getAllocationCoverage),
};

const executeValidatedTool = async (toolName, args = {}, periodArg = {}) => {
  if (!Object.prototype.hasOwnProperty.call(TOOL_REGISTRY, toolName)) {
    throw Object.assign(new Error(`Unauthorized or unknown CHANI tool: "${String(toolName)}".`), { status: 400 });
  }
  const safeArgs = (args && typeof args === 'object' && !Array.isArray(args)) ? args : {};
  return TOOL_REGISTRY[toolName](safeArgs, periodArg);
};

module.exports = {
  resolveValidatedPeriod,
  loadPeriodFacultyDataset,
  executeValidatedTool,
  TOOL_REGISTRY,
  sanitizeTextParam,
  normalizeAcademicYearInput,
  normalizeSem,
  searchFaculty,
  getFacultyProfile,
  getFacultyWorkload,
  getFacultyCourseAllocations,
  getFacultyTimetable,
  getFacultyPreferences,
  getFacultySubmissionStatus,
  getDepartmentWorkloadSummary,
  getOverloadedFaculty,
  getUnderloadedFaculty,
  getUnassignedFaculty,
  getPendingAllocations,
  getCourseFacultyMapping,
  compareFacultyWorkload,
  getAcademicYearSummary,
  getSemesterSummary,
  getWorkloadDistribution,
  getFacultyFullBundle,
  getAcademicYearDetails: TOOL_REGISTRY.getAcademicYearDetails,
  compareAcademicYears: TOOL_REGISTRY.compareAcademicYears,
  getPrograms: TOOL_REGISTRY.getPrograms,
  getYearDetails: TOOL_REGISTRY.getYearDetails,
  getSectionDetails: TOOL_REGISTRY.getSectionDetails,
  compareSections: TOOL_REGISTRY.compareSections,
  searchCourses: TOOL_REGISTRY.searchCourses,
  queryFacultyCrossModule: TOOL_REGISTRY.queryFacultyCrossModule,
  getFacultyRecommendations: TOOL_REGISTRY.getFacultyRecommendations,
  getAllocationCoverage: TOOL_REGISTRY.getAllocationCoverage,
};
