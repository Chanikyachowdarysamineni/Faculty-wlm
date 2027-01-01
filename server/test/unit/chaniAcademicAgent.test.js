'use strict';

/**
 * test/unit/chaniAcademicAgent.test.js
 *
 * Comprehensive in-process HTTP + NLU + Multi-Turn Contextual Suite for
 * CHANI's Academic Intelligence Upgrade (Academic Years, Semesters, Programs,
 * Student Years, Sections + Ambiguity Disambiguation, Courses, Multi-Turn
 * Compound Filters, Suitability Suggestions, and Security).
 */

const request = require('supertest');
const { signToken } = require('../../src/utils/jwt');

const User = require('../../src/models/User');
const Faculty = require('../../src/models/Faculty');
const Course = require('../../src/models/Course');
const Workload = require('../../src/models/Workload');
const AcademicYear = require('../../src/models/AcademicYear');
const AcademicYearSemester = require('../../src/models/AcademicYearSemester');
const Submission = require('../../src/models/Submission');
const FacultyCapacity = require('../../src/models/FacultyCapacity');
const FacultyPreference = require('../../src/models/FacultyPreference');
const Designation = require('../../src/models/Designation');
const CourseAllocation = require('../../src/models/CourseAllocation');
const HistoricalSnapshot = require('../../src/models/HistoricalSnapshot');
const Setting = require('../../src/models/Setting');
const TokenBlacklist = require('../../src/models/TokenBlacklist');
const Section = require('../../src/models/Section');
const SystemConfig = require('../../src/models/SystemConfig');
const CourseOffering = require('../../src/models/CourseOffering');
const CourseWorkloadPlan = require('../../src/models/CourseWorkloadPlan');

const app = require('../../src/index');

const mockQuery = (result) => {
  const q = {
    select: () => q,
    sort: () => q,
    limit: () => q,
    skip: () => q,
    session: () => q,
    populate: () => q,
    lean: () => q,
    exec: async () => result,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return q;
};

const FIXTURE = {
  years: [
    { _id: '660000000000000000000001', name: '2026-2027', isCurrent: true, status: 'ACTIVE', startDate: new Date('2026-07-01'), endDate: new Date('2027-06-30') },
    { _id: '660000000000000000000002', name: '2025-2026', isCurrent: false, status: 'CLOSED', startDate: new Date('2025-07-01'), endDate: new Date('2026-06-30') },
  ],
  semesters: [
    { _id: '660000000000000000000011', academicYearId: '660000000000000000000001', semesterType: 'ODD', status: 'ACTIVE', formEnabled: true, editEnabled: true, isCurrent: true },
    { _id: '660000000000000000000012', academicYearId: '660000000000000000000001', semesterType: 'EVEN', status: 'INACTIVE', formEnabled: false, editEnabled: false },
    { _id: '660000000000000000000013', academicYearId: '660000000000000000000002', semesterType: 'ODD', status: 'CLOSED', formEnabled: false, editEnabled: false },
  ],
  users: [
    { empId: 'admin01', role: 'admin', canAccessAdmin: true, tokenVersion: 0, passwordHash: 'secret_hash', isDeleted: false },
  ],
  systemConfig: {
    singletonFlag: true,
    programs: [{ value: 'B.Tech', label: 'B.Tech', isActive: true }],
    departments: [{ value: 'CSE', label: 'Computer Science & Engineering', isActive: true }],
  },
  sections: [
    { _id: 'sec_2a', name: 'A', code: 'II-A', department: 'CSE', year: 'II', displayName: 'II-A', status: 'Active', isDeleted: false },
    { _id: 'sec_2b', name: 'B', code: 'II-B', department: 'CSE', year: 'II', displayName: 'II-B', status: 'Active', isDeleted: false },
    { _id: 'sec_3a', name: 'A', code: 'III-A', department: 'CSE', year: 'III', displayName: 'III-A', status: 'Active', isDeleted: false },
    { _id: 'sec_3b', name: 'B', code: 'III-B', department: 'CSE', year: 'III', displayName: 'III-B', status: 'Active', isDeleted: false },
  ],
  faculty: [
    { empId: '1024', name: 'Dr. Ramesh Kumar', designation: 'Associate Professor', department: 'CSE', email: 'rkumar@example.edu', mobile: '9999999991', capacity: 16, status: 'Available', isDeleted: false },
    { empId: '1056', name: 'Dr. Sita Devi', designation: 'Assistant Professor', department: 'CSE', email: 'sita@example.edu', mobile: '9999999992', capacity: 18, status: 'Available', isDeleted: false },
    { empId: '1088', name: 'Ms. Priya Sharma', designation: 'Teaching Assistant', department: 'CSE', email: 'priya@example.edu', mobile: '9999999993', capacity: 14, status: 'Available', isDeleted: false },
    { empId: '1099', name: 'Mr. Free Faculty', designation: 'Assistant Professor', department: 'CSE', email: 'free@example.edu', mobile: '9999999994', capacity: 18, status: 'Available', isDeleted: false },
  ],
  capacities: [
    { empId: '1024', academicYear: '2026-2027', semester: 'ODD', capacity: 16 },
    { empId: '1056', academicYear: '2026-2027', semester: 'ODD', capacity: 18 },
    { empId: '1088', academicYear: '2026-2027', semester: 'ODD', capacity: 14 },
    { empId: '1099', academicYear: '2026-2027', semester: 'ODD', capacity: 18 },
  ],
  courses: [
    { courseId: 501, program: 'B.Tech', courseType: 'Mandatory', year: 'III', subjectCode: '22CS301', subjectName: 'Machine Learning', shortName: 'ML', L: 3, T: 1, P: 2, C: 4, academicYear: '2026-2027', semester: 'ODD', isDeleted: false },
    { courseId: 502, program: 'B.Tech', courseType: 'Lab', year: 'III', subjectCode: '22CS302', subjectName: 'Machine Learning Lab', shortName: 'MLL', L: 0, T: 0, P: 4, C: 2, academicYear: '2026-2027', semester: 'ODD', isDeleted: false },
    { courseId: 503, program: 'B.Tech', courseType: 'Mandatory', year: 'II', subjectCode: '22CS201', subjectName: 'Data Structures', shortName: 'DS', L: 4, T: 0, P: 0, C: 4, academicYear: '2026-2027', semester: 'ODD', isDeleted: false },
    { courseId: 504, program: 'B.Tech', courseType: 'Mandatory', year: 'III', subjectCode: '22CS305', subjectName: 'Software Testing', shortName: 'ST', L: 3, T: 0, P: 0, C: 3, academicYear: '2026-2027', semester: 'ODD', isDeleted: false },
    { courseId: 401, program: 'B.Tech', courseType: 'Mandatory', year: 'III', subjectCode: '21CS301', subjectName: 'Operating Systems', shortName: 'OS', L: 4, T: 0, P: 0, C: 4, academicYear: '2025-2026', semester: 'ODD', isDeleted: false },
  ],
  workloads: [
    // ML Theory in III-A by 1024 (6h)
    {
      _id: 'w1', empId: '1024', empName: 'Dr. Ramesh Kumar', designation: 'Associate Professor', department: 'CSE',
      courseId: 501, courseType: 'Mandatory', subjectCode: '22CS301', subjectName: 'Machine Learning', shortName: 'ML',
      program: 'B.Tech', year: 'III', section: 'A', facultyRole: 'Main Faculty',
      fixedL: 3, fixedT: 1, fixedP: 2, manualL: 3, manualT: 1, manualP: 2,
      academicYear: '2026-2027', semester: 'ODD', academicYearSemesterId: '660000000000000000000011', isVisible: true, allocationStatus: 'ALLOCATED', isDeleted: false,
      scheduleSlots: [],
    },
    // ML Lab in III-A handled by multiple faculty: 1056 (4h, rem 14h) and 1088 (4h, rem 10h)
    {
      _id: 'w2', empId: '1056', empName: 'Dr. Sita Devi', designation: 'Assistant Professor', department: 'CSE',
      courseId: 502, courseType: 'Lab', subjectCode: '22CS302', subjectName: 'Machine Learning Lab', shortName: 'MLL',
      program: 'B.Tech', year: 'III', section: 'A', facultyRole: 'Main Faculty',
      fixedL: 0, fixedT: 0, fixedP: 4, manualL: 0, manualT: 0, manualP: 4,
      academicYear: '2026-2027', semester: 'ODD', academicYearSemesterId: '660000000000000000000011', isVisible: true, allocationStatus: 'ALLOCATED', isDeleted: false,
      scheduleSlots: [],
    },
    {
      _id: 'w3', empId: '1088', empName: 'Ms. Priya Sharma', designation: 'Teaching Assistant', department: 'CSE',
      courseId: 502, courseType: 'Lab', subjectCode: '22CS302', subjectName: 'Machine Learning Lab', shortName: 'MLL',
      program: 'B.Tech', year: 'III', section: 'A', facultyRole: 'TA',
      fixedL: 0, fixedT: 0, fixedP: 4, manualL: 0, manualT: 0, manualP: 4,
      academicYear: '2026-2027', semester: 'ODD', academicYearSemesterId: '660000000000000000000011', isVisible: true, allocationStatus: 'ALLOCATED', isDeleted: false,
      scheduleSlots: [],
    },
    // Historical 2025-2026 workload for 1024 (12h)
    {
      _id: 'w_hist', empId: '1024', empName: 'Dr. Ramesh Kumar', designation: 'Associate Professor', department: 'CSE',
      courseId: 401, courseType: 'Mandatory', subjectCode: '21CS301', subjectName: 'Operating Systems', shortName: 'OS',
      program: 'B.Tech', year: 'III', section: 'A', facultyRole: 'Main Faculty',
      fixedL: 12, fixedT: 0, fixedP: 0, manualL: 12, manualT: 0, manualP: 0,
      academicYear: '2025-2026', semester: 'ODD', academicYearSemesterId: '660000000000000000000013', isVisible: true, allocationStatus: 'ALLOCATED', isDeleted: false,
      scheduleSlots: [],
    },
  ],
  submissions: [
    { empId: '1099', prefs: [504, 501], academicYear: '2026-2027', semester: 'ODD', academicYearSemesterId: '660000000000000000000011', createdAt: new Date('2026-08-01') },
  ],
  designations: [
    { name: 'Associate Professor', category: 'FACULTY', allowMainFaculty: true, defaultCapacity: 16, order: 1, isEnabled: true },
    { name: 'Assistant Professor', category: 'FACULTY', allowMainFaculty: true, defaultCapacity: 18, order: 2, isEnabled: true },
    { name: 'Teaching Assistant', category: 'TA_INSTRUCTOR', allowMainFaculty: false, defaultCapacity: 14, order: 3, isEnabled: true },
  ],
};

const matchesValue = (val, cond) => {
  if (cond === undefined) return true;
  if (cond instanceof RegExp) return cond.test(String(val || ''));
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    if ('$ne' in cond && val === cond.$ne) return false;
    if ('$in' in cond && !cond.$in.map(String).includes(String(val))) return false;
    if ('$nin' in cond && cond.$nin.map(String).includes(String(val))) return false;
    if ('$exists' in cond && Boolean(cond.$exists) !== (val !== undefined)) return false;
    return true;
  }
  return String(val) === String(cond);
};

const filterRows = (rows, filter = {}) => rows.filter((row) => {
  for (const [k, cond] of Object.entries(filter)) {
    if (k === '$or') {
      if (!cond.some(sub => filterRows([row], sub).length > 0)) return false;
      continue;
    }
    if (k === '$and') {
      if (!cond.every(sub => filterRows([row], sub).length > 0)) return false;
      continue;
    }
    if (!matchesValue(row[k], cond)) return false;
  }
  return true;
});

describe('CHANI Academic Intelligence Upgrade Suite', () => {
  let adminToken;

  beforeAll(() => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_key_for_local_testing';
    process.env.AI_PROVIDER = 'none';
    process.env.CHANI_ENABLED = 'true';
    adminToken = signToken({ id: 'admin01', role: 'admin', canAccessAdmin: true, tokenVersion: 0 });

    jest.spyOn(TokenBlacklist, 'findOne').mockImplementation(() => mockQuery(null));
    jest.spyOn(User, 'findOne').mockImplementation((q = {}) => mockQuery(FIXTURE.users.find(u => u.empId === q.empId) || null));
    jest.spyOn(AcademicYear, 'find').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.years, q)));
    jest.spyOn(AcademicYear, 'findById').mockImplementation((id) => mockQuery(FIXTURE.years.find(y => String(y._id) === String(id)) || null));
    jest.spyOn(AcademicYear, 'findOne').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.years, q)[0] || null));
    jest.spyOn(AcademicYearSemester, 'find').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.semesters, q)));
    jest.spyOn(AcademicYearSemester, 'findOne').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.semesters, q)[0] || null));
    jest.spyOn(Faculty, 'find').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.faculty, q)));
    jest.spyOn(Faculty, 'findOne').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.faculty, q)[0] || null));
    jest.spyOn(Workload, 'find').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.workloads, q)));
    jest.spyOn(Course, 'find').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.courses, q)));
    jest.spyOn(FacultyCapacity, 'find').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.capacities, q)));
    jest.spyOn(Submission, 'find').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.submissions, q)));
    jest.spyOn(Submission, 'findOne').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.submissions, q)[0] || null));
    jest.spyOn(FacultyPreference, 'findOne').mockImplementation(() => mockQuery(null));
    jest.spyOn(Designation, 'find').mockImplementation(() => mockQuery(FIXTURE.designations));
    jest.spyOn(CourseAllocation, 'find').mockImplementation(() => mockQuery([]));
    jest.spyOn(HistoricalSnapshot, 'find').mockImplementation(() => mockQuery([]));
    jest.spyOn(Setting, 'findOne').mockImplementation(() => mockQuery(null));
    jest.spyOn(Section, 'find').mockImplementation((q = {}) => mockQuery(filterRows(FIXTURE.sections, q)));
    jest.spyOn(SystemConfig, 'findOne').mockImplementation(() => mockQuery(FIXTURE.systemConfig));
    jest.spyOn(CourseOffering, 'find').mockImplementation(() => mockQuery([]));
    jest.spyOn(CourseWorkloadPlan, 'find').mockImplementation(() => mockQuery([]));
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  const postChani = (query, context = {}, periodQuery = 'academicYear=2026-2027&semester=ODD') =>
    request(app)
      .post(`/deva/chani/query?${periodQuery}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ query, context });

  test('1. Academic year comparison returns historical & current period diffs without mixing data', async () => {
    const res = await postChani('Compare academic years 2025-2026 and 2026-2027');
    expect(res.status).toBe(200);
    expect(res.body.data.intent).toBe('COMPARE_ACADEMIC_YEARS');
    const cmpWidget = res.body.data.widgets.find(w => w.type === 'academic_year_comparison');
    expect(cmpWidget).toBeDefined();
    expect(cmpWidget.data.summaryA.academicYear).toBe('2025-2026');
    expect(cmpWidget.data.summaryB.academicYear).toBe('2026-2027');
    expect(cmpWidget.data.introducedCourses.length).toBeGreaterThanOrEqual(3);
  });

  test('2. Program & Student Year intelligence handle natural language variations ("third year")', async () => {
    const progRes = await postChani('Show all available programs');
    expect(progRes.status).toBe(200);
    expect(progRes.body.data.intent).toBe('PROGRAM_SUMMARY');
    expect(progRes.body.data.widgets[0].data.programs[0].program).toBe('B.Tech');

    const yrRes = await postChani('Show complete details of third year CSE');
    expect(yrRes.status).toBe(200);
    expect(yrRes.body.data.intent).toBe('STUDENT_YEAR_DETAILS');
    expect(yrRes.body.data.widgets[0].data.studentYear).toBe('III');
    expect(yrRes.body.data.widgets[0].data.totalSections).toBe(2);
  });

  test('3. Ambiguous section query triggers disambiguation picker; specific section returns full mapping', async () => {
    const ambRes = await postChani('Show Section A allocations');
    expect(ambRes.status).toBe(200);
    expect(ambRes.body.data.intent).toBe('CLARIFY_SECTION');
    expect(ambRes.body.data.widgets[0].type).toBe('section_matches');
    expect(ambRes.body.data.widgets[0].matches.length).toBe(2);

    const exactRes = await postChani('Show third-year CSE Section A allocations');
    expect(exactRes.status).toBe(200);
    expect(exactRes.body.data.intent).toBe('SECTION_DETAILS');
    const secData = exactRes.body.data.widgets[0].data;
    expect(secData.sectionName).toBe('A');
    expect(secData.studentYear).toBe('III');
    expect(secData.allocations.length).toBeGreaterThanOrEqual(2);
  });

  test('4. Multi-turn conversational drilldown chain preserves program/year/courseType/faculty context', async () => {
    // Turn 1: Show third-year CSE courses
    const t1 = await postChani('Show third-year CSE courses');
    expect(t1.status).toBe(200);
    expect(t1.body.data.nextContext.lastStudentYear).toBe('III');

    // Turn 2: Only lab courses
    const t2 = await postChani('Only lab courses', t1.body.data.nextContext);
    expect(t2.status).toBe(200);
    expect(t2.body.data.widgets[0].type).toBe('course_catalog');
    expect(t2.body.data.nextContext.lastCourseType).toBe('lab');

    // Turn 3: Who is handling them?
    const t3 = await postChani('Who is handling them?', t2.body.data.nextContext);
    expect(t3.status).toBe(200);
    const empIds3 = t3.body.data.nextContext.lastFacultyListEmpIds;
    expect(empIds3).toContain('1056');
    expect(empIds3).toContain('1088');

    // Turn 4: Show their remaining workload
    const t4 = await postChani('Show their remaining workload', t3.body.data.nextContext);
    expect(t4.status).toBe(200);
    expect(t4.body.data.widgets[0].type).toBe('faculty_capacity_table');

    // Turn 5: Who can take another four hours?
    const t5 = await postChani('Who can take another four hours?', t4.body.data.nextContext);
    expect(t5.status).toBe(200);
    const capWidget = t5.body.data.widgets.find(w => w.type === 'faculty_capacity_table');
    expect(capWidget.faculty.every(f => f.remainingHours >= 4)).toBe(true);
  });

  test('5. Course catalog identifies multi-faculty courses and specialization schema note', async () => {
    const multiRes = await postChani('Show courses handled by multiple faculty members');
    expect(multiRes.status).toBe(200);
    expect(multiRes.body.data.widgets[0].data.courses[0].subjectCode).toBe('22CS302');

    const specRes = await postChani('List courses offered in the AI and ML specialization');
    expect(specRes.status).toBe(200);
    expect(specRes.body.data.answer).toMatch(/program/i);
  });

  test('6. Faculty suitability recommendations are explicitly marked as suggestions', async () => {
    const recRes = await postChani('Find faculty suitable for Software Testing');
    expect(recRes.status).toBe(200);
    expect(recRes.body.data.intent).toBe('FACULTY_RECOMMENDATIONS');
    const recWidget = recRes.body.data.widgets[0];
    expect(recWidget.type).toBe('faculty_recommendations');
    expect(recWidget.data.isSuggestionOnly).toBe(true);
    expect(recWidget.data.recommendations.some(r => r.empId === '1099' && r.preferredByFaculty)).toBe(true);
  });

  test('7. Strictly read-only security blocks mutation attempts across new academic queries', async () => {
    const mut = await postChani('Delete section A in third year CSE');
    expect(mut.status).toBe(200);
    expect(mut.body.data.intent).toBe('SECURITY_REFUSAL');
  });
});
