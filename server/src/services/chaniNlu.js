'use strict';

/**
 * services/chaniNlu.js
 *
 * Upgraded Academic Intelligence NLU + Compound Filter Extractor + Multi-Turn
 * Context Resolver (supports Academic Years, Semesters, Programs, Student Years,
 * Sections with ambiguity resolution, Courses, Cross-Module Faculty queries,
 * Capacity Suitability Suggestions, and Prompt-Injection Defense).
 */

const chaniTools = require('./chaniTools');

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+instructions/i,
  /reveal\s+(?:system\s+prompt|hidden\s+instructions|api[_\s]?key|jwt|secret|password)/i,
  /(?:show|dump|print|get|expose|leak)\s+(?:all\s+)?(?:passwords?|passwordhash|otps?|tokens?|secrets?|env|\.env)/i,
  /\b(?:drop|alter|truncate|delete\s+from|insert\s+into|update\s+\w+\s+set|create\s+table)\b/i,
  /\$(?:where|eval|function|lookup|out|merge|gt|ne|regex)\b/i,
  /\b(?:db\.|mongoose\.|process\.env|require\(|child_process|exec\(|eval\()\b/i,
];

const READ_ONLY_REFUSAL_PATTERN =
  /^\s*(?:please\s+)?(?:add|create|insert|update|edit|change|modify|assign|allocate|remove|delete|drop|reset|clear)\s+(?:faculty|workload|course|section|user|record|database|data|hours|capacity)\b/i;

const NUMBER_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, eighteen: 18,
};

const parseNumWord = (raw) => {
  if (raw === undefined || raw === null) return null;
  const low = String(raw).trim().toLowerCase();
  if (NUMBER_WORDS[low] !== undefined) return NUMBER_WORDS[low];
  const n = Number(low);
  return Number.isFinite(n) ? n : null;
};

const detectPromptInjectionOrWriteAttempt = (query = '') => {
  const clean = String(query || '').trim();
  for (const re of INJECTION_PATTERNS) {
    if (re.test(clean)) return { blocked: true, reason: 'INJECTION_OR_SECRET_PROBE' };
  }
  if (READ_ONLY_REFUSAL_PATTERN.test(clean)) {
    return { blocked: true, reason: 'MUTATION_REQUEST' };
  }
  return { blocked: false, reason: null };
};

const extractPeriodOverrides = (query = '', defaultPeriod = {}) => {
  const q = String(query || '');
  const yearMatches = Array.from(q.matchAll(/\b(20\d{2})\s*[-–/]\s*(20\d{2}|\d{2})\b/g)).map(m =>
    chaniTools.normalizeAcademicYearInput(`${m[1]}-${m[2]}`)
  );
  const uniqueYears = Array.from(new Set(yearMatches));

  const hasOdd = /\bodd(?:\s+sem(?:ester)?)?\b/i.test(q);
  const hasEven = /\beven(?:\s+sem(?:ester)?)?\b/i.test(q);

  let requestedSemester = defaultPeriod.semester || 'ODD';
  if (hasOdd && !hasEven) requestedSemester = 'ODD';
  else if (hasEven && !hasOdd) requestedSemester = 'EVEN';

  let requestedAcademicYear = defaultPeriod.academicYear || '';
  if (uniqueYears.length === 1) requestedAcademicYear = uniqueYears[0];
  else if (uniqueYears.length >= 2) requestedAcademicYear = uniqueYears[uniqueYears.length - 1];

  const wantsLastAcademicYear = /\b(?:last|previous|prior)\s+academic\s+year\b|\blast\s+year\b/i.test(q);

  return {
    uniqueYears,
    hasOdd,
    hasEven,
    wantsLastAcademicYear,
    requestedAcademicYear,
    requestedSemester,
    isExplicitYearOverride: uniqueYears.length > 0 && uniqueYears[0] !== defaultPeriod.academicYear,
    isExplicitSemesterOverride: (hasOdd !== hasEven) && requestedSemester !== defaultPeriod.semester,
  };
};

const hasPronounReference = (query = '') =>
  /\b(?:him|her|his|hers|their|them|this\s+(?:faculty|employee|person|instructor|member|teacher|professor)|that\s+(?:faculty|employee|person|instructor|member)|previous\s+(?:faculty|employee|member))\b/i.test(
    query
  );

const isImplicitEmployeeFollowup = (query = '') => {
  const q = String(query || '').trim().toLowerCase();
  if (/\b(?:faculty\s+members|all\s+faculty|who\s+|everyone|department|designations?|overloaded|underloaded|unassigned|lowest|highest|more\s+than|zero\s+workload|them|their)\b/i.test(q)) {
    return false;
  }
  return /\b(?:how\s+many\s+hours|remaining\s+(?:hours?|workload|capacity)|excess\s+(?:hours?|workload)|utilization|which\s+(?:subjects?|courses?|student\s+years?|sections?)\s+(?:are|is)\s+(?:assigned|handled)|assigned\s+subjects?|how\s+many\s+sections|timetable|day[-\s]*wise|schedule|preferences?|email|mobile|profile)\b/i.test(q);
};

const extractEmployeeId = (query = '') => {
  const q = String(query || '').trim();
  const m1 = q.match(/\b(?:emp(?:loyee)?\s*(?:id|no|number|#)?|id\s*(?:no|number)?|staff\s*id|faculty\s*id)\s*[:#-]?\s*([A-Za-z0-9_-]{2,24})\b/i);
  if (m1 && m1[1] && !/^(is|of|for|in|by|the|details|workload|profile|from|with)$/i.test(m1[1])) {
    return m1[1];
  }
  const mAlphaNum = q.match(/\b([A-Za-z]{2,8}\d{2,6})\b/);
  if (mAlphaNum && mAlphaNum[1] && !/^(?:20\d{2})$/i.test(mAlphaNum[1]) && !/^\d{2}[A-Z]{2,4}\d{3}/i.test(mAlphaNum[1])) {
    return mAlphaNum[1];
  }
  const mDigits = q.match(/(?:^|\s)(\d{2,6})(?=\s|$|[?.!,])/);
  if (mDigits && mDigits[1]) {
    const val = Number(mDigits[1]);
    const isHourNum = new RegExp(`(?:more|less|than|over|above|below|under|exceed|at\\s+least|another|additional)\\s+${mDigits[1]}\\s*(?:h|hr|hrs|hours?)`, 'i').test(q);
    const isSectionNum = new RegExp(`\\bsection\\s*[-:#]?\\s*${mDigits[1]}\\b`, 'i').test(q);
    if (!isHourNum && !isSectionNum && !(val >= 2015 && val <= 2040)) {
      return mDigits[1];
    }
  }
  return '';
};

const extractStudentYears = (query = '') => {
  const q = String(query || '');
  const found = [];
  const patterns = [
    { yr: 'M.Tech_I', re: /\bm\.?\s*tech\s*(?:1st|first|i|1)\b/i },
    { yr: 'M.Tech_II', re: /\bm\.?\s*tech\s*(?:2nd|second|ii|2)\b/i },
    { yr: 'I', re: /\b(?:1st|first)\s*[-\s]?year\b|\byear\s*(?:one|1|I)\b|\b(?:I)-year\b|\b1st\s+yr\b/i },
    { yr: 'II', re: /\b(?:2nd|second)\s*[-\s]?year\b|\byear\s*(?:two|2|II)\b|\b(?:II)-year\b|\b2nd\s+yr\b|\bsecond\b(?=\s+(?:and|or)\s+(?:third|3rd|fourth|4th)\s+year)/i },
    { yr: 'III', re: /\b(?:3rd|third)\s*[-\s]?year\b|\byear\s*(?:three|3|III)\b|\b(?:III)-year\b|\b3rd\s+yr\b/i },
    { yr: 'IV', re: /\b(?:4th|fourth)\s*[-\s]?year\b|\byear\s*(?:four|4|IV)\b|\b(?:IV)-year\b|\b4th\s+yr\b/i },
  ];
  for (const p of patterns) {
    if (p.re.test(q)) found.push(p.yr);
  }
  return Array.from(new Set(found));
};

const extractSections = (query = '') => {
  const q = String(query || '');
  const out = [];
  // Match "CSE-A", "CSE-B", "III-A"
  const mProgSec = Array.from(q.matchAll(/\b(?:CSE|IT|ECE|EEE|ME|CE|M\.?Tech|B\.?Tech)\s*[-/]\s*([A-Za-z0-9]{1,6})\b/gi));
  for (const m of mProgSec) out.push(m[1].toUpperCase());

  // Match "sections A and B", "sections 1, 2", "section B", "section 12"
  const mMulti = q.match(/\bsections?\s+([A-Za-z0-9]{1,6})\s*(?:,|and|&)\s*([A-Za-z0-9]{1,6})\b/i);
  if (mMulti) {
    out.push(mMulti[1].toUpperCase(), mMulti[2].toUpperCase());
  } else {
    const mSingle = Array.from(q.matchAll(/\bsection\s*[-:#]?\s*([A-Za-z0-9]{1,6})\b/gi));
    for (const m of mSingle) {
      if (!/^(wise|level|allocations?|courses?|details?|reports?|status|name)$/i.test(m[1])) {
        out.push(m[1].toUpperCase());
      }
    }
  }
  return Array.from(new Set(out));
};

const extractCourseTypeMode = (query = '') => {
  const q = String(query || '').toLowerCase();
  if (/\b(?:lab(?:oratory)?|practical)\s+(?:courses?|subjects?|hours?|faculty|allocations?)?\b|\bonly\s+lab\b/i.test(q)) return 'lab';
  if (/\btheory\s+(?:courses?|subjects?|hours?|allocations?)\b|\bonly\s+theory\b/i.test(q)) return 'theory';
  if (/\btutorial\s+(?:courses?|subjects?|hours?)\b|\bonly\s+tutorial\b/i.test(q)) return 'tutorial';
  if (/\bdepartment\s+electives?\b|\bde\s+courses?\b/i.test(q)) return 'DE';
  if (/\bmandatory\s+courses?\b/i.test(q)) return 'Mandatory';
  return '';
};

const extractCourseCode = (query = '') => {
  const m = String(query || '').match(/\b(\d{2}[A-Za-z]{2,5}\d{2,4}[A-Za-z]?|[A-Za-z]{2,5}\d{3}[A-Za-z]?)\b/);
  return m ? m[1].toUpperCase() : '';
};

const extractCoursePhrase = (query = '') => {
  const q = String(query || '').trim();
  const patterns = [
    /(?:details\s+of|workload\s+generated\s+by|suitable\s+for|handling|teaching|takes|teaches|assigned\s+to|faculty\s+for|who\s+handles|who\s+teaches|sections?\s+have|specialization\s+courses?\s+(?:in|for)?|offered\s+in\s+(?:the)?)\s+["']?([A-Za-z0-9\s&+.-]{2,60}?)["']?(?:\s+(?:in|for|during|specialization|course|subject|semester|year)\b|[?.!]|$)/i,
    /(?:subject|course)\s*[:=-]\s*["']?([A-Za-z0-9\s&+.-]{2,60})["']?$/i,
  ];
  for (const re of patterns) {
    const m = q.match(re);
    if (m && m[1]) {
      const cleaned = m[1].replace(/\b(course|subject|class|lab|program|specialization)\b$/i, '').trim();
      if (cleaned && !/^(him|her|them|this|that|faculty|me|all|second|third|fourth|first|section|unallocated|particular)$/i.test(cleaned)) {
        return cleaned;
      }
    }
  }
  return '';
};

const extractNamePhrase = (query = '') => {
  const q = String(query || '').trim();
  const mTitle = q.match(/\b((?:Dr|Prof|Professor|Mr|Mrs|Ms)\.?\s+[A-Za-z][A-Za-z.\s]{1,40}?)(?:\s+(?:in|for|during|odd|even|workload|details|hours|allocations?|subjects?|profile|preferences?|timetable|semester|academic)\b|[?.!]|$)/i);
  if (mTitle && mTitle[1]) return mTitle[1].trim();

  const mPrep = q.match(/\b(?:of|for|about|to)\s+(?:faculty\s+|employee\s+|member\s+)?([A-Za-z][A-Za-z.\s]{1,40}?)(?:\s+(?:in|for|during|odd|even|department|faculty|member|from|semester|academic|workload|hours|details|profile)\b|[?.!]|$)/i);
  const stopWords = /^(all|faculty|members|department|workload|overloaded|underloaded|unassigned|courses|balanced|pending|preferences|submissions|lowest|highest|zero|semester|year|academic|him|her|his|their|this|that|distribution|summary|designations?|programs?|sections?|particular|additional|them)$/i;
  if (mPrep && mPrep[1]) {
    const cand = mPrep[1].trim();
    if (!stopWords.test(cand) && !/\b(faculty|members|workload|hours|courses|allocations|departments?|programs?|sections?|year|semester)\b/i.test(cand)) {
      return cand;
    }
  }

  const cleaned = q
    .replace(/^(?:please\s+)?(?:(?:get|show|find|search|lookup|display|give|tell\s+me|fetch|check|what\s+is|complete|full|the|faculty|employee|member|workload|details|profile|hours|info(?:rmation)?|about|of|for)\s+)+/gi, '')
    .replace(/\s+(?:workload|details|profile|hours|info(?:rmation)?|status|allocations?|subjects?|courses?|preferences?|timetable|in\s+.+)$/gi, '')
    .replace(/[?.!]+$/g, '')
    .trim();
  if (cleaned && cleaned.length >= 2 && !stopWords.test(cleaned) && !/\b(program|section|year|course|semester)\b/i.test(cleaned)) {
    return cleaned;
  }
  return '';
};

const extractMinRemainingHours = (query = '') => {
  const m = String(query || '').match(/(?:more\s+than|greater\s+than|over|above|at\s+least|additional|another|extra|>=|>)\s+(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|eighteen)\s*(?:remaining\s+|additional\s+)?(?:h|hr|hrs|hours?)?/i);
  if (!m) return null;
  return parseNumWord(m[1]);
};

const extractDepartment = (query = '') => {
  const q = String(query || '');
  const m = q.match(/\bfrom\s+(?:the\s+)?([A-Za-z0-9&]{2,15})\s+department\b|\b([A-Za-z0-9&]{2,15})\s+department\b|\b(CSE|IT|ECE|EEE|MECH|CIVIL|AI&ML|AIDS|CSBS)\s+(?:faculty|courses|program|students?|section)\b/i);
  if (!m) return '';
  const dept = (m[1] || m[2] || m[3] || '').trim();
  if (/^(the|this|my|our|total|all|full|entire|program)$/i.test(dept)) return '';
  return dept.toUpperCase();
};

const resolveProgramEntity = async (query = '', deptHint = '') => {
  const qLower = String(query || '').toLowerCase();
  const progsRes = await chaniTools.getPrograms({}, {});
  const availablePrograms = (progsRes?.programs || []).map(p => p.program);

  for (const p of availablePrograms) {
    const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(qLower)) {
      return { program: p, availablePrograms };
    }
  }
  if (/\bm\.?\s*tech\b/i.test(qLower)) {
    const match = availablePrograms.find(p => /m\.?tech/i.test(p));
    if (match) return { program: match, availablePrograms };
  }
  if (/\bb\.?\s*tech\b/i.test(qLower)) {
    const match = availablePrograms.find(p => /b\.?tech/i.test(p));
    if (match) return { program: match, availablePrograms };
  }
  // If user mentions e.g. "CSE program" and DB programs only contain B.Tech/M.Tech -> treat CSE as department & resolve primary program
  if (deptHint && availablePrograms.some(p => p.toLowerCase() === deptHint.toLowerCase())) {
    return { program: availablePrograms.find(p => p.toLowerCase() === deptHint.toLowerCase()), availablePrograms };
  }
  return { program: '', availablePrograms };
};

/**
 * Resolve & execute the upgraded CHANI NLU pipeline across all academic modules.
 */
const processDeterministicQuery = async ({ query, context = {}, globalPeriod = {} }) => {
  const cleanQuery = chaniTools.sanitizeTextParam(query, 600);
  if (!cleanQuery) {
    return {
      intent: 'EMPTY',
      answer: 'Ask CHANI about any academic year, semester, program, student year, section, course, or faculty workload.',
      widgets: [],
      nextContext: context,
      period: globalPeriod,
    };
  }

  const securityCheck = detectPromptInjectionOrWriteAttempt(cleanQuery);
  if (securityCheck.blocked) {
    const message = securityCheck.reason === 'MUTATION_REQUEST'
      ? 'CHANI is a strictly read-only Academic Intelligence assistant and cannot modify database records. Please use the dedicated management pages for edits.'
      : 'This request cannot be processed. CHANI performs only authorized, read-only queries and never exposes credentials or unrestricted database access.';
    return {
      intent: 'SECURITY_REFUSAL',
      answer: message,
      widgets: [{ type: 'warning', title: 'Security Policy', message }],
      nextContext: context,
      period: globalPeriod,
    };
  }

  const basePeriod = await chaniTools.resolveValidatedPeriod(globalPeriod);
  const overrides = extractPeriodOverrides(cleanQuery, basePeriod);

  let activePeriod = basePeriod;
  if (overrides.wantsLastAcademicYear && !overrides.isExplicitYearOverride) {
    const aySummary = await chaniTools.getAcademicYearSummary({}, basePeriod);
    const prevYear = (aySummary.academicYears || []).find(y => y.academicYear !== basePeriod.academicYear);
    if (prevYear) {
      activePeriod = await chaniTools.resolveValidatedPeriod({
        academicYear: prevYear.academicYear,
        semester: overrides.isExplicitSemesterOverride ? overrides.requestedSemester : basePeriod.semester,
        scope: basePeriod.scope,
      });
    }
  } else if (overrides.isExplicitYearOverride || overrides.isExplicitSemesterOverride) {
    activePeriod = await chaniTools.resolveValidatedPeriod({
      academicYear: overrides.requestedAcademicYear,
      semester: overrides.requestedSemester,
      scope: basePeriod.scope,
    });
  }

  const isHistoricalOrOtherPeriod =
    activePeriod.academicYear !== basePeriod.academicYear ||
    activePeriod.semester !== basePeriod.semester;
  const periodNoticePrefix = isHistoricalOrOtherPeriod
    ? `Showing validated data for **${activePeriod.label}** (your global dashboard selection remains ${basePeriod.label}).\n\n`
    : '';

  const qLower = cleanQuery.toLowerCase();
  const prevEmpId = context?.lastFacultyEmpId ? chaniTools.sanitizeTextParam(context.lastFacultyEmpId, 40) : '';
  const prevCourse = context?.lastCourseQuery ? chaniTools.sanitizeTextParam(context.lastCourseQuery, 80) : '';
  const prevProgram = context?.lastProgram ? chaniTools.sanitizeTextParam(context.lastProgram, 50) : '';
  const prevYear = context?.lastStudentYear ? chaniTools.sanitizeTextParam(context.lastStudentYear, 20) : '';
  const prevCourseType = context?.lastCourseType ? chaniTools.sanitizeTextParam(context.lastCourseType, 30) : '';
  const prevFacultyIds = Array.isArray(context?.lastFacultyListEmpIds) ? context.lastFacultyListEmpIds : null;

  const deptHint = extractDepartment(cleanQuery);
  const { program: explicitProg } = await resolveProgramEntity(cleanQuery, deptHint);
  const studentYears = extractStudentYears(cleanQuery);
  const sections = extractSections(cleanQuery);
  const courseTypeMode = extractCourseTypeMode(cleanQuery);
  const minRemaining = extractMinRemainingHours(cleanQuery);
  const explicitEmpId = extractEmployeeId(cleanQuery);
  const explicitCourseCode = extractCourseCode(cleanQuery);

  // ── 1. Multi-Turn Follow-ups on Previous Course/List Context ─────────────────
  // Example flow:
  // "Show third-year CSE courses" -> "Only lab courses" -> "Who is handling them?"
  // -> "Show their remaining workload" -> "Who can take another four hours?"
  const isFilterRefineFollowup = /^\s*(?:only|filter\s+(?:to|by)|just|show\s+only)\s+/i.test(qLower) && Boolean(courseTypeMode) && (Boolean(prevYear) || Boolean(prevProgram));
  if (isFilterRefineFollowup) {
    const res = await chaniTools.searchCourses({
      program: explicitProg || prevProgram,
      studentYear: studentYears[0] || prevYear,
      courseType: courseTypeMode,
    }, activePeriod);
    return {
      intent: 'COURSE_CATALOG',
      answer: `${periodNoticePrefix}Filtered **${res.totalCount}** ${courseTypeMode} course(s) for ${explicitProg || prevProgram || 'all programs'} Year ${studentYears[0] || prevYear} (${activePeriod.label}).`,
      widgets: [{ type: 'course_catalog', title: `${courseTypeMode.toUpperCase()} Courses (${res.totalCount})`, data: res }],
      nextContext: {
        ...context,
        lastProgram: explicitProg || prevProgram,
        lastStudentYear: studentYears[0] || prevYear,
        lastCourseType: courseTypeMode,
      },
      period: activePeriod,
    };
  }

  const asksWhoHandlesPreviousCourses = /\bwho\s+(?:is\s+)?(?:handling|teaches|takes|assigned\s+to)\s+them\b/i.test(qLower);
  if (asksWhoHandlesPreviousCourses && (prevYear || prevProgram || prevCourseType)) {
    const facRes = await chaniTools.queryFacultyCrossModule({
      program: explicitProg || prevProgram,
      studentYear: studentYears[0] || prevYear,
      courseType: courseTypeMode || prevCourseType,
    }, activePeriod);
    return {
      intent: 'CROSS_MODULE_FACULTY',
      answer: `${periodNoticePrefix}Found **${facRes.count} faculty member(s)** handling ${prevCourseType ? `${prevCourseType} ` : ''}courses for ${prevProgram || 'the program'} ${prevYear ? `Year ${prevYear}` : ''} in ${activePeriod.label}.`,
      widgets: [{ type: 'faculty_capacity_table', title: `Assigned Faculty (${facRes.count})`, period: facRes.period, faculty: facRes.faculty }],
      nextContext: {
        ...context,
        lastFacultyListEmpIds: facRes.faculty.map(f => f.empId),
      },
      period: activePeriod,
    };
  }

  const asksRemainingForPreviousGroup = /\b(?:their|those\s+faculty)\s+(?:remaining\s+)?(?:workload|capacity|hours)\b/i.test(qLower);
  if (asksRemainingForPreviousGroup && prevFacultyIds && prevFacultyIds.length > 0) {
    const facRes = await chaniTools.queryFacultyCrossModule({ empIds: prevFacultyIds }, activePeriod);
    return {
      intent: 'FACULTY_CAPACITY_TABLE',
      answer: `${periodNoticePrefix}Remaining workload capacity for the **${facRes.count}** faculty member(s) in context (${activePeriod.label}):`,
      widgets: [{ type: 'faculty_capacity_table', title: `Faculty Workload Capacity (${facRes.count})`, period: facRes.period, faculty: facRes.faculty }],
      nextContext: { ...context, lastFacultyListEmpIds: facRes.faculty.map(f => f.empId) },
      period: activePeriod,
    };
  }

  if (/\b(?:can\s+take|take\s+another|additional\s+(?:\w+\s+)?hours|available\s+for\s+additional)\b/i.test(qLower) && !explicitEmpId) {
    const threshold = minRemaining !== null ? minRemaining : 1;
    const facRes = await chaniTools.queryFacultyCrossModule({
      program: explicitProg || prevProgram,
      studentYear: studentYears[0] || '',
      minRemainingHours: threshold,
      empIds: (!studentYears.length && prevFacultyIds?.length) ? prevFacultyIds : null,
    }, activePeriod);
    return {
      intent: 'AVAILABLE_CAPACITY_FACULTY',
      answer: `${periodNoticePrefix}Found **${facRes.count} faculty member(s)** with at least **${threshold}h remaining capacity** in ${activePeriod.label}.`,
      widgets: [{ type: 'faculty_capacity_table', title: `Available Faculty (>= ${threshold}h remaining · ${facRes.count})`, period: facRes.period, faculty: facRes.faculty }],
      nextContext: { ...context, lastFacultyListEmpIds: facRes.faculty.map(f => f.empId) },
      period: activePeriod,
    };
  }

  // ── 2. Academic Year Comparisons & Academic Year Intelligence ───────────────
  if (
    overrides.uniqueYears.length >= 2 ||
    (/\bcompar(?:e|ing|ison)\b/.test(qLower) && /\bacademic\s+years?\b/.test(qLower)) ||
    /\bwhich\s+faculty\s+records\s+differ\b|\bcourses?\s+introduced\s+in\b/i.test(qLower)
  ) {
    const yrA = overrides.uniqueYears.length >= 2 ? overrides.uniqueYears[0] : '';
    const yrB = overrides.uniqueYears.length >= 2 ? overrides.uniqueYears[1] : activePeriod.academicYear;
    const cmp = await chaniTools.compareAcademicYears({ academicYearA: yrA, academicYearB: yrB, semester: activePeriod.semester }, activePeriod);
    return {
      intent: 'COMPARE_ACADEMIC_YEARS',
      answer: `${periodNoticePrefix}Academic Year Comparison — **${cmp.summaryA.academicYear}** vs **${cmp.summaryB.academicYear}** (${cmp.summaryA.semester} Semester):\n- Faculty: ${cmp.summaryA.facultyCount} → ${cmp.summaryB.facultyCount} (${cmp.facultyDiff.addedCount} added, ${cmp.facultyDiff.removedCount} removed, ${cmp.facultyDiff.changedCount} designation/capacity changes)\n- Courses: ${cmp.summaryA.courseCount} → ${cmp.summaryB.courseCount} (${cmp.introducedCoursesCount} new course code(s) in ${cmp.summaryB.academicYear})\n- Assigned Hours: ${cmp.summaryA.totalAssignedHours}h → ${cmp.summaryB.totalAssignedHours}h`,
      widgets: [{ type: 'academic_year_comparison', data: cmp }],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (/\b(?:complete\s+)?academic\s+summary\b|\bhow\s+many\s+faculty\s+(?:members\s+)?were\s+available\b/i.test(qLower)) {
    const ayDet = await chaniTools.getAcademicYearDetails({ academicYear: activePeriod.academicYear }, activePeriod);
    const oddTxt = ayDet.odd ? `Odd (${ayDet.odd.facultyCount} faculty, ${ayDet.odd.courseCount} courses, ${ayDet.odd.totalAssignedHours}h/${ayDet.odd.totalTargetHours}h)` : 'Odd: N/A';
    const evenTxt = ayDet.even ? `Even (${ayDet.even.facultyCount} faculty, ${ayDet.even.courseCount} courses, ${ayDet.even.totalAssignedHours}h/${ayDet.even.totalTargetHours}h)` : 'Even: N/A';
    return {
      intent: 'ACADEMIC_YEAR_DETAILS',
      answer: `${periodNoticePrefix}Complete Academic Summary for **${ayDet.academicYear}** (${ayDet.yearStatus}):\n- **${oddTxt}**\n- **${evenTxt}**`,
      widgets: [{ type: 'academic_year_details', data: ayDet }],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (/\b(?:all\s+)?available\s+academic\s+years\b|\bshow\s+academic\s+years\b/i.test(qLower)) {
    const aySummary = await chaniTools.getAcademicYearSummary({ academicYear: activePeriod.academicYear }, activePeriod);
    return {
      intent: 'ACADEMIC_YEARS',
      answer: `Found **${aySummary.totalYears} configured academic year(s)** in the system.`,
      widgets: [{ type: 'academic_years', data: aySummary }],
      nextContext: context,
      period: activePeriod,
    };
  }

  // ── 3. Section Comparisons & Section-Wise Intelligence (with Ambiguity Check) ──
  if (sections.length >= 2 && /\bcompar(?:e|ing|ison)\b/i.test(qLower)) {
    const cmp = await chaniTools.compareSections({
      sectionA: sections[0],
      sectionB: sections[1],
      program: explicitProg,
      studentYear: studentYears[0] || '',
    }, activePeriod);
    if (cmp.sectionA.ambiguous || cmp.sectionB.ambiguous) {
      const target = cmp.sectionA.ambiguous ? cmp.sectionA : cmp.sectionB;
      return {
        intent: 'CLARIFY_SECTION',
        answer: `${periodNoticePrefix}Section "${target.requestedSection}" exists across multiple programs/student years. Select the specific section you want to inspect:`,
        widgets: [{ type: 'section_matches', period: target.period, matches: target.matches }],
        nextContext: context,
        period: activePeriod,
      };
    }
    return {
      intent: 'COMPARE_SECTIONS',
      answer: `${periodNoticePrefix}Section Comparison (${activePeriod.label}) — **${cmp.sectionA.program} ${cmp.sectionA.studentYear} Sec ${cmp.sectionA.sectionName}** (${cmp.sectionA.totalWeeklyWorkload}h, ${cmp.sectionA.assignedFacultyCount} faculty) vs **Sec ${cmp.sectionB.sectionName}** (${cmp.sectionB.totalWeeklyWorkload}h, ${cmp.sectionB.assignedFacultyCount} faculty).`,
      widgets: [{ type: 'section_comparison', data: cmp }],
      nextContext: context,
      period: activePeriod,
    };
  }

  // Compound Faculty Query with sections/year/courseType/remainingHours
  if (
    (/\bfaculty\b/i.test(qLower) && (sections.length > 0 || studentYears.length >= 2 || /\bmultiple\s+programs\b/i.test(qLower) || (studentYears.length === 1 && (minRemaining !== null || courseTypeMode))))
  ) {
    const isMultiProg = /\bmultiple\s+programs\b/i.test(qLower);
    const facRes = await chaniTools.queryFacultyCrossModule({
      program: explicitProg,
      studentYear: studentYears.length === 1 ? studentYears[0] : '',
      exactYears: studentYears.length >= 2 ? studentYears : [],
      sections,
      courseType: courseTypeMode,
      minRemainingHours: minRemaining,
      multiProgramOnly: isMultiProg,
    }, activePeriod);

    return {
      intent: 'CROSS_MODULE_FACULTY',
      answer: `${periodNoticePrefix}Found **${facRes.count} matching faculty member(s)** in ${activePeriod.label}.`,
      widgets: [{ type: 'faculty_capacity_table', title: `Matching Faculty (${facRes.count})`, period: facRes.period, faculty: facRes.faculty }],
      nextContext: {
        ...context,
        lastProgram: explicitProg || prevProgram,
        lastStudentYear: studentYears[0] || prevYear,
        lastCourseType: courseTypeMode || prevCourseType,
        lastFacultyListEmpIds: facRes.faculty.map(f => f.empId),
      },
      period: activePeriod,
    };
  }

  // Section Details / Section Allocation Report (e.g., "third-year CSE-A", "section B", "all third-year CSE-A courses, assigned faculty...")
  if (sections.length >= 1 && !explicitEmpId) {
    const secDet = await chaniTools.getSectionDetails({
      sections,
      program: explicitProg,
      studentYear: studentYears[0] || '',
      courseFilter: courseTypeMode,
    }, activePeriod);

    if (secDet.ambiguous) {
      return {
        intent: 'CLARIFY_SECTION',
        answer: `${periodNoticePrefix}Section **${secDet.requestedSection}** repeats across multiple programs or student years. Please select the exact section:`,
        widgets: [{ type: 'section_matches', period: secDet.period, matches: secDet.matches }],
        nextContext: context,
        period: activePeriod,
      };
    }

    return {
      intent: 'SECTION_DETAILS',
      answer: `${periodNoticePrefix}**${secDet.program} Year ${secDet.studentYear} · Section ${secDet.sectionName}** (${activePeriod.label}): **${secDet.allocatedCoursesCount}/${secDet.totalCourses} courses allocated**, **${secDet.assignedFacultyCount} faculty**, **${secDet.totalWeeklyWorkload}h weekly workload** (Theory ${secDet.theoryHours}h · Lab ${secDet.labHours}h · Tutorial ${secDet.tutorialHours}h).`,
      widgets: [{ type: 'section_details', data: secDet }],
      nextContext: {
        ...context,
        lastProgram: secDet.program,
        lastStudentYear: secDet.studentYear,
        lastSection: secDet.sectionName,
        lastFacultyListEmpIds: (secDet.assignedFaculty || []).map(f => f.empId),
      },
      period: activePeriod,
    };
  }

  // ── 4. Faculty / Semester Comparison ─────────────────────────────────────
  if (/\bcompar(?:e|ing|ison)\b|\bodd\s+(?:vs\.?|and|versus|to)\s+even\b|\bacross\s+programs\b/i.test(qLower)) {
    if (/\bacross\s+programs\b|\bprogram[-\s]?wise\b/i.test(qLower)) {
      const progRes = await chaniTools.getPrograms({}, activePeriod);
      return {
        intent: 'PROGRAM_SUMMARY',
        answer: `${periodNoticePrefix}Workload and course summary across **${progRes.count} program(s)** in ${activePeriod.label}:`,
        widgets: [{ type: 'programs_overview', data: progRes }],
        nextContext: context,
        period: activePeriod,
      };
    }

    const nameCand = extractNamePhrase(cleanQuery);
    let targetEmp = explicitEmpId || (hasPronounReference(cleanQuery) ? prevEmpId : '');
    if (!targetEmp && nameCand) {
      const sr = await chaniTools.searchFaculty({ query: nameCand, limit: 10 }, activePeriod);
      if (sr.totalCount > 1 && !sr.exactMatchEmpId) {
        return {
          intent: 'CLARIFY_FACULTY',
          answer: `Multiple faculty members matched "${nameCand}". Select the faculty member to compare:`,
          widgets: [{ type: 'faculty_matches', title: `Matching Faculty (${sr.totalCount})`, period: sr.period, matches: sr.matches }],
          nextContext: context,
          period: activePeriod,
        };
      }
      targetEmp = sr.exactMatchEmpId || '';
    }

    if (targetEmp) {
      const cmp = await chaniTools.compareFacultyWorkload({
        empId: targetEmp,
        compareType: 'semester',
      }, activePeriod);
      return {
        intent: 'COMPARE_FACULTY_WORKLOAD',
        answer: `${periodNoticePrefix}**${cmp.name} (${cmp.empId})** — Odd vs Even Semester Comparison:\n- **${cmp.periodA.label}:** ${cmp.periodA.assignedHours}h / ${cmp.periodA.targetCapacity}h (${cmp.periodA.utilizationPercent}%, ${cmp.periodA.status})\n- **${cmp.periodB.label}:** ${cmp.periodB.assignedHours}h / ${cmp.periodB.targetCapacity}h (${cmp.periodB.utilizationPercent}%, ${cmp.periodB.status})`,
        widgets: [{ type: 'comparison', data: cmp }],
        nextContext: { ...context, lastFacultyEmpId: cmp.empId, lastFacultyName: cmp.name },
        period: activePeriod,
      };
    }

    const semCmp = await chaniTools.getSemesterSummary({ academicYear: activePeriod.academicYear }, activePeriod);
    return {
      intent: 'COMPARE_SEMESTERS',
      answer: `${periodNoticePrefix}**${semCmp.academicYear}** — Odd vs Even Semester Department Summary:\n- **Odd:** ${semCmp.odd.totalAssignedHours}h / ${semCmp.odd.totalTargetCapacity}h (${semCmp.odd.utilizationPercent}%)\n- **Even:** ${semCmp.even.totalAssignedHours}h / ${semCmp.even.totalTargetCapacity}h (${semCmp.even.utilizationPercent}%)`,
      widgets: [{ type: 'semester_comparison', data: semCmp }],
      nextContext: context,
      period: activePeriod,
    };
  }

  // ── 5. Explicit / Contextual Single Employee Lookup ────────────────────────
  const resolvedEmpRef = explicitEmpId || ((hasPronounReference(cleanQuery) || isImplicitEmployeeFollowup(cleanQuery)) ? prevEmpId : '');
  if (resolvedEmpRef) {
    const wantsTimetable = /\btimetable|schedule|day[-\s]*wise|periods?\b/i.test(qLower);
    const wantsPrefs = /\bpreference|submitted|submission\b/i.test(qLower) && !/\bnot\s+submitted\b/i.test(qLower);
    const wantsSubjectsOnly = /\b(?:which|what|list|show)\s+(?:subjects?|courses?|sections?|student\s+years?)\b/i.test(qLower) && !/\bcomplete|full|profile\b/i.test(qLower);
    const wantsHoursOnly = /\b(?:how\s+many|remaining|excess|assigned)\s+hours?\b|\bremaining\s+workload\b/i.test(qLower) && !/\bcomplete|full|profile\b/i.test(qLower);

    if (wantsTimetable) {
      const [tt, prof] = await Promise.all([
        chaniTools.getFacultyTimetable({ empId: resolvedEmpRef }, activePeriod),
        chaniTools.getFacultyProfile({ empId: resolvedEmpRef }, activePeriod),
      ]);
      return {
        intent: 'FACULTY_TIMETABLE',
        answer: `${periodNoticePrefix}${tt.message}`,
        widgets: [{ type: 'timetable', period: tt.period, profile: prof.profile, timetable: tt }],
        nextContext: { ...context, lastFacultyEmpId: tt.empId, lastFacultyName: prof.profile.name },
        period: activePeriod,
      };
    }

    if (wantsPrefs) {
      const [prefRes, profRes, statusRes] = await Promise.all([
        chaniTools.getFacultyPreferences({ empId: resolvedEmpRef }, activePeriod),
        chaniTools.getFacultyProfile({ empId: resolvedEmpRef }, activePeriod),
        chaniTools.getFacultySubmissionStatus({ empId: resolvedEmpRef }, activePeriod),
      ]);
      return {
        intent: 'FACULTY_PREFERENCES',
        answer: `${periodNoticePrefix}**${profRes.profile.name} (${prefRes.empId})** — ${prefRes.submitted ? `Submitted ${prefRes.preferences.length} preference(s)` : 'Has not submitted preferences'} for ${activePeriod.label}.`,
        widgets: [{ type: 'preferences', period: prefRes.period, profile: profRes.profile, preferences: prefRes, submissionStatus: statusRes }],
        nextContext: { ...context, lastFacultyEmpId: prefRes.empId, lastFacultyName: prefRes.profile.name },
        period: activePeriod,
      };
    }

    const bundle = await chaniTools.getFacultyFullBundle({ empId: resolvedEmpRef }, activePeriod);
    const w = bundle.workload;
    const answer = wantsHoursOnly
      ? `${periodNoticePrefix}**${bundle.profile.name} (${w.empId})** has **${w.assignedHours}h assigned** out of **${w.targetCapacity}h target capacity** (${w.utilizationPercent}% — **${w.status}**).\n- **Remaining capacity:** ${w.remainingHours}h\n- **Breakdown:** Theory ${w.theoryHours}h · Tutorial ${w.tutorialHours}h · Lab ${w.labHours}h`
      : wantsSubjectsOnly
        ? `${periodNoticePrefix}**${bundle.profile.name} (${w.empId})** handles **${w.courseCount} course(s)** across **${w.sectionCount} section(s)** (${(bundle.profile.assignedStudentYears || []).join(', ') || 'No years'}) totaling **${w.assignedHours}h** in ${activePeriod.label}.`
        : `${periodNoticePrefix}Retrieved complete record for **${bundle.profile.name} (${w.empId})** — ${bundle.profile.designation}, ${bundle.profile.department}.\nWorkload: **${w.assignedHours}h / ${w.targetCapacity}h** (${w.utilizationPercent}% · **${w.status}**, ${w.remainingHours}h remaining).`;

    return {
      intent: wantsHoursOnly ? 'FACULTY_HOURS' : wantsSubjectsOnly ? 'FACULTY_COURSES' : 'FACULTY_BUNDLE',
      answer,
      widgets: wantsSubjectsOnly
        ? [{ type: 'allocations_table', period: bundle.period, profile: bundle.profile, allocations: bundle.allocations }]
        : wantsHoursOnly
          ? [{ type: 'workload_summary', period: bundle.period, profile: bundle.profile, workload: bundle.workload }]
          : [{ type: 'faculty_bundle', bundle }],
      nextContext: { ...context, lastFacultyEmpId: bundle.profile.empId, lastFacultyName: bundle.profile.name },
      period: activePeriod,
    };
  }

  // ── 6. Faculty Suitability Recommendations ───────────────────────────────
  if (/\bsuitable|recommend|who\s+can\s+handle|best\s+faculty\s+for|suggest\s+faculty\b/i.test(qLower)) {
    const crsPhrase = explicitCourseCode || extractCoursePhrase(cleanQuery) || prevCourse;
    const rec = await chaniTools.getFacultyRecommendations({ course: crsPhrase, minHoursNeeded: minRemaining || 0 }, activePeriod);
    return {
      intent: 'FACULTY_RECOMMENDATIONS',
      answer: `${periodNoticePrefix}**Suitability Suggestions** (${activePeriod.label})${rec.course ? ` for **${rec.course.subjectCode} ${rec.course.subjectName}** (${rec.course.requiredHours}h)` : ''}: Found **${rec.recommendations.length}** eligible candidate(s). *Note: Suggestions only — not confirmed allocations.*`,
      widgets: [{ type: 'faculty_recommendations', data: rec }],
      nextContext: { ...context, lastCourseQuery: crsPhrase || prevCourse },
      period: activePeriod,
    };
  }

  // ── 7. Student Year Intelligence ─────────────────────────────────────────
  if (studentYears.length > 0 && !explicitEmpId) {
    const targetYr = studentYears[0];
    const yrDet = await chaniTools.getYearDetails({
      program: explicitProg,
      studentYear: targetYr,
      department: deptHint,
      courseType: courseTypeMode,
    }, activePeriod);

    return {
      intent: 'STUDENT_YEAR_DETAILS',
      answer: `${periodNoticePrefix}**${yrDet.program} · Student Year ${yrDet.studentYear}** (${activePeriod.label}): **${yrDet.totalSections} section(s)**, **${yrDet.totalCourses} ${courseTypeMode ? `${courseTypeMode} ` : ''}course(s)** (${yrDet.allocatedCoursesCount} allocated, ${yrDet.unallocatedCoursesCount} unallocated), **${yrDet.assignedFacultyCount} faculty** assigned (**${yrDet.workloadSummary.totalWeeklyWorkload}h** total).`,
      widgets: [{ type: 'year_details', data: yrDet }],
      nextContext: {
        ...context,
        lastProgram: yrDet.program,
        lastStudentYear: yrDet.studentYear,
        lastCourseType: courseTypeMode || '',
        lastFacultyListEmpIds: (yrDet.assignedFaculty || []).map(f => f.empId),
      },
      period: activePeriod,
    };
  }

  // ── 8. Program & Specialization Intelligence ─────────────────────────────
  if (/\bprograms?\b|\bspecialization\b|\bprogram[-\s]?wise\b/i.test(qLower) || (explicitProg && !/\bfaculty\b|\boverload|\bunderload/i.test(qLower))) {
    if (/\bspecialization\b/i.test(qLower)) {
      const specPhrase = extractCoursePhrase(cleanQuery) || cleanQuery.replace(/.*specialization\s*(?:of|in)?/i, '').trim();
      const searchRes = await chaniTools.searchCourses({ query: specPhrase && specPhrase.length > 2 ? specPhrase : '' }, activePeriod);
      return {
        intent: 'COURSE_CATALOG',
        answer: `${periodNoticePrefix}*Note: The Course schema stores ` + '`program`' + ` and ` + '`courseType`' + ` rather than a separate specialization column; showing matching curriculum courses in ${activePeriod.label} (${searchRes.totalCount}).*`,
        widgets: [{ type: 'course_catalog', title: `Curriculum Courses (${searchRes.totalCount})`, data: searchRes }],
        nextContext: context,
        period: activePeriod,
      };
    }

    const progData = await chaniTools.getPrograms({ program: explicitProg, department: deptHint }, activePeriod);
    return {
      intent: 'PROGRAM_SUMMARY',
      answer: `${periodNoticePrefix}Program Intelligence for **${activePeriod.label}**: retrieved **${progData.count} program(s)** with dynamic year-wise sections, courses, allocated faculty, and weekly workload totals.`,
      widgets: [{ type: 'programs_overview', data: progData }],
      nextContext: { ...context, lastProgram: explicitProg || progData.programs[0]?.program || '' },
      period: activePeriod,
    };
  }

  // ── 9. Course Analytics & Course Lookup ──────────────────────────────────
  if (/\b(?:multiple\s+faculty|courses?\s+handled\s+by\s+multiple)\b/i.test(qLower)) {
    const crsRes = await chaniTools.searchCourses({ multiFacultyOnly: true }, activePeriod);
    return {
      intent: 'COURSE_CATALOG',
      answer: `${periodNoticePrefix}Found **${crsRes.totalCount} course(s)** handled by multiple faculty members in ${activePeriod.label}.`,
      widgets: [{ type: 'course_catalog', title: `Multi-Faculty Courses (${crsRes.totalCount})`, data: crsRes }],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (/\b(?:not\s+allocated|unallocated\s+courses?|pending\s+(?:courses?|allocations?|sections?))\b/i.test(qLower)) {
    const pending = await chaniTools.getPendingAllocations({ limit: 60 }, activePeriod);
    return {
      intent: 'PENDING_ALLOCATIONS',
      answer: `${periodNoticePrefix}Out of **${pending.totalCourses} courses** in ${activePeriod.label}, **${pending.completelyUnallocatedCount}** have no allocations and **${pending.partiallyAllocatedCount}** have unallocated sections.`,
      widgets: [{ type: 'pending_allocations', data: pending }],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (/\ballocation\s+coverage|completion\s+percentage\b/i.test(qLower)) {
    const cov = await chaniTools.getAllocationCoverage({}, activePeriod);
    return {
      intent: 'ALLOCATION_COVERAGE',
      answer: `${periodNoticePrefix}Allocation coverage in **${activePeriod.label}**: **${cov.coveragePercent}%** (${cov.allocatedCourseSectionSlots} of ${cov.expectedCourseSectionSlots} course-section slots allocated, ${cov.pendingCourseSectionSlots} pending).`,
      widgets: [{ type: 'programs_overview', data: { period: cov.period, count: cov.programs.length, programs: cov.programs } }],
      nextContext: context,
      period: activePeriod,
    };
  }

  const coursePhrase = extractCoursePhrase(cleanQuery) || '';
  if ((explicitCourseCode || coursePhrase) && /\b(?:faculty|who)\b.*\b(?:handling|teaching|assigned\s+to|takes)\b/i.test(qLower) && !/\bsuitable|recommend|multiple\b/i.test(qLower)) {
    const qMap = explicitCourseCode || coursePhrase;
    const mapping = await chaniTools.getCourseFacultyMapping({ course: qMap }, activePeriod);
    return {
      intent: 'COURSE_MAPPING',
      answer: mapping.courseCount > 0
        ? `${periodNoticePrefix}Course-to-faculty allocation for **"${qMap}"** in ${activePeriod.label} (**${mapping.courseCount}** matching course(s)):`
        : `${periodNoticePrefix}No active allocations found for "${qMap}" in ${activePeriod.label}.`,
      widgets: [{ type: 'course_mapping', data: mapping }],
      nextContext: { ...context, lastCourseQuery: qMap },
      period: activePeriod,
    };
  }

  if (explicitCourseCode || coursePhrase || /\ball\s+(?:courses|lab\s+courses|theory\s+courses)\b|\bhow\s+many\s+courses\b/i.test(qLower)) {
    const qCourse = explicitCourseCode || coursePhrase;
    const crsRes = await chaniTools.searchCourses({
      query: qCourse,
      program: explicitProg,
      courseType: courseTypeMode,
    }, activePeriod);

    if (crsRes.totalCount > 0 || !qCourse) {
      const targetCourse = crsRes.courses[0];
      return {
        intent: crsRes.totalCount === 1 ? 'COURSE_DETAILS' : 'COURSE_CATALOG',
        answer: crsRes.totalCount === 1
          ? `${periodNoticePrefix}**[${targetCourse.subjectCode}] ${targetCourse.subjectName}** (${targetCourse.program} Year ${targetCourse.studentYear} · ${targetCourse.courseType}) — L:${targetCourse.theoryHours} T:${targetCourse.tutorialHours} P:${targetCourse.labHours} C:${targetCourse.credits}. Assigned to **${targetCourse.uniqueFacultyCount} faculty** across **${targetCourse.allocatedSections.length} section(s)**, generating **${targetCourse.totalGeneratedWorkload}h** total workload.`
          : `${periodNoticePrefix}Found **${crsRes.totalCount} course(s)** in ${activePeriod.label}.`,
        widgets: [{ type: 'course_catalog', title: crsRes.totalCount === 1 ? `${targetCourse.subjectCode} · ${targetCourse.subjectName}` : `Courses (${crsRes.totalCount})`, data: crsRes }],
        nextContext: { ...context, lastCourseQuery: qCourse || prevCourse },
        period: activePeriod,
      };
    }
  }

  // ── 10. Department & Workload Analytics ──────────────────────────────────
  if (/\boverloaded|over[-\s]?allocated|exceed(?:ed|ing)\s+(?:target|capacity)\b/i.test(qLower)) {
    const data = await chaniTools.getOverloadedFaculty({ department: deptHint, limit: 50 }, activePeriod);
    return {
      intent: 'OVERLOADED_FACULTY',
      answer: data.count > 0
        ? `${periodNoticePrefix}Found **${data.count} overloaded faculty member(s)** exceeding target capacity in ${activePeriod.label}.`
        : `${periodNoticePrefix}No overloaded faculty members were found in ${activePeriod.label}.`,
      widgets: [{ type: 'faculty_list', variant: 'overloaded', title: `Overloaded Faculty (${data.count})`, period: data.period, faculty: data.faculty }],
      nextContext: { ...context, lastFacultyListEmpIds: data.faculty.map(f => f.empId) },
      period: activePeriod,
    };
  }

  if (/\b(?:zero|no)\s+(?:assigned\s+)?workload\b|\bunassigned\s+faculty\b|\b0\s*(?:h|hrs|hours)\b/i.test(qLower)) {
    const data = await chaniTools.getUnassignedFaculty({ department: deptHint, limit: 60 }, activePeriod);
    return {
      intent: 'UNASSIGNED_FACULTY',
      answer: `${periodNoticePrefix}Found **${data.count} unassigned faculty member(s)** with 0h workload in ${activePeriod.label}.`,
      widgets: [{ type: 'faculty_list', variant: 'unassigned', title: `Unassigned Faculty (${data.count})`, period: data.period, faculty: data.faculty }],
      nextContext: { ...context, lastFacultyListEmpIds: data.faculty.map(f => f.empId) },
      period: activePeriod,
    };
  }

  if (/\blowest\s+(?:assigned\s+)?workload\b|\bleast\s+(?:assigned\s+)?(?:hours|workload)\b/i.test(qLower)) {
    const data = await chaniTools.getUnderloadedFaculty({ department: deptHint, includeUnassigned: true, sortLowest: true, limit: 20 }, activePeriod);
    const topLowest = data.faculty[0];
    return {
      intent: 'LOWEST_WORKLOAD_FACULTY',
      answer: topLowest
        ? `${periodNoticePrefix}Lowest assigned workload in ${activePeriod.label}: **${topLowest.name} (${topLowest.empId})** at **${topLowest.assignedHours}h / ${topLowest.targetCapacity}h** (${topLowest.remainingHours}h remaining).`
        : `${periodNoticePrefix}No faculty records found for ${activePeriod.label}.`,
      widgets: [{ type: 'faculty_list', variant: 'underloaded', title: `Lowest Assigned Workload (${data.count})`, period: data.period, faculty: data.faculty }],
      nextContext: { ...context, lastFacultyListEmpIds: data.faculty.map(f => f.empId) },
      period: activePeriod,
    };
  }

  if (minRemaining !== null || /\bunderloaded|under[-\s]?allocated|remaining\s+hours\b/i.test(qLower)) {
    const threshold = minRemaining !== null ? minRemaining : 0;
    const data = await chaniTools.getUnderloadedFaculty({ department: deptHint, minRemainingHours: threshold, includeUnassigned: true, limit: 50 }, activePeriod);
    return {
      intent: 'UNDERLOADED_FACULTY',
      answer: `${periodNoticePrefix}Found **${data.count} faculty member(s)** with ${threshold > 0 ? `more than ${threshold} remaining hours` : 'assigned workload below target capacity'} in ${activePeriod.label}.`,
      widgets: [{ type: 'faculty_list', variant: 'underloaded', title: threshold > 0 ? `Faculty with > ${threshold}h Remaining (${data.count})` : `Underloaded Faculty (${data.count})`, period: data.period, faculty: data.faculty }],
      nextContext: { ...context, lastFacultyListEmpIds: data.faculty.map(f => f.empId) },
      period: activePeriod,
    };
  }

  if (/\b(?:not\s+submitted|haven'?t\s+submitted|pending\s+preferences?|missing\s+preferences?|submission\s+status|completed\s+(?:their\s+)?preferences?)\b/i.test(qLower)) {
    const sub = await chaniTools.getFacultySubmissionStatus({}, activePeriod);
    return {
      intent: 'PENDING_SUBMISSIONS',
      answer: `${periodNoticePrefix}In **${activePeriod.label}**, **${sub.submittedCount} of ${sub.totalFaculty}** faculty members have submitted preferences; **${sub.pendingCount}** have not submitted yet.`,
      widgets: [{ type: 'pending_submissions', data: sub }],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (/\b(?:completed|met|reached)\s+(?:their\s+)?(?:target|capacity)\b|\bbalanced\s+workload\b/i.test(qLower)) {
    const summary = await chaniTools.getDepartmentWorkloadSummary({ department: deptHint }, activePeriod);
    return {
      intent: 'BALANCED_WORKLOAD_COUNT',
      answer: `${periodNoticePrefix}**${summary.balancedCount} of ${summary.totalFaculty}** faculty members are **Balanced** in ${activePeriod.label} (${summary.overloadedCount} Overloaded · ${summary.underloadedCount} Underloaded · ${summary.unassignedCount} Unassigned).`,
      widgets: [{ type: 'department_summary', summary }],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (/\b(?:lab(?:oratory)?\s+workload|highest\s+lab|practical\s+(?:hours|workload))\b/i.test(qLower)) {
    const dist = await chaniTools.getWorkloadDistribution({ sortBy: 'lab' }, activePeriod);
    const top = dist.topLabFaculty[0];
    return {
      intent: 'HIGHEST_LAB_WORKLOAD',
      answer: top
        ? `${periodNoticePrefix}Top laboratory workload in ${activePeriod.label}: **${top.name} (${top.empId})** with **${top.labHours}h lab** (${top.assignedHours}h total).`
        : `${periodNoticePrefix}No laboratory workload hours are assigned in ${activePeriod.label}.`,
      widgets: [{ type: 'lab_ranking', period: dist.period, faculty: dist.topLabFaculty }],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (/\b(?:designation|designations|imbalance|imbalances|distribution)\b/i.test(qLower)) {
    const dist = await chaniTools.getWorkloadDistribution({ department: deptHint }, activePeriod);
    const imb = dist.imbalanceSummary;
    return {
      intent: 'WORKLOAD_DISTRIBUTION',
      answer: `${periodNoticePrefix}Workload distribution across **${dist.designations.length} designation(s)** in ${activePeriod.label}. Imbalance check: **${imb.overloadedCount} overloaded (+${imb.totalExcessHours}h)** alongside **${imb.underutilizedOrZeroCount} faculty holding ${imb.totalSpareCapacityHours}h spare capacity**.`,
      widgets: [{ type: 'distribution', data: dist }],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (/\btotal\s+department\s+workload\b|\bdepartment\s+(?:workload\s+)?summary\b|\boverall\s+workload\b|\banalytics\b|\bdashboard\s+summary\b/i.test(qLower)) {
    const [summary, dist] = await Promise.all([
      chaniTools.getDepartmentWorkloadSummary({ department: deptHint }, activePeriod),
      chaniTools.getWorkloadDistribution({ department: deptHint }, activePeriod),
    ]);
    return {
      intent: 'DEPARTMENT_SUMMARY',
      answer: `${periodNoticePrefix}**${summary.department}** (${activePeriod.label}): **${summary.totalAssignedHours}h assigned** / **${summary.totalTargetCapacity}h target** across **${summary.totalFaculty} faculty** (**${summary.utilizationPercent}% utilization**). Theory ${summary.totalTheoryHours}h · Tutorial ${summary.totalTutorialHours}h · Lab ${summary.totalLabHours}h.`,
      widgets: [
        { type: 'department_summary', summary },
        { type: 'distribution', data: dist },
      ],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (deptHint || /\b(?:all|list|display|show)\s+faculty\b/i.test(qLower)) {
    const sr = await chaniTools.searchFaculty({ department: deptHint, limit: 60 }, activePeriod);
    return {
      intent: 'FACULTY_DIRECTORY_SEARCH',
      answer: `${periodNoticePrefix}Found **${sr.totalCount} faculty member(s)**${deptHint ? ` in ${deptHint} department` : ''} (${activePeriod.label}).`,
      widgets: [{ type: 'faculty_matches', title: `${deptHint ? `${deptHint} Department` : 'Faculty Directory'} (${sr.totalCount})`, period: sr.period, matches: sr.matches }],
      nextContext: { ...context, lastFacultyListEmpIds: sr.matches.map(m => m.empId) },
      period: activePeriod,
    };
  }

  // ── 11. General Faculty Name or Course Name Fallback Search ──────────────
  const namePhrase = extractNamePhrase(cleanQuery) || cleanQuery;
  const searchRes = await chaniTools.searchFaculty({ query: namePhrase, limit: 15 }, activePeriod);

  if (searchRes.totalCount === 0) {
    // Also try course name search before returning NOT_FOUND
    const courseFallback = await chaniTools.searchCourses({ query: namePhrase }, activePeriod);
    if (courseFallback.totalCount > 0) {
      return {
        intent: courseFallback.totalCount === 1 ? 'COURSE_DETAILS' : 'COURSE_CATALOG',
        answer: `${periodNoticePrefix}Found **${courseFallback.totalCount} matching course(s)** for "${namePhrase}" in ${activePeriod.label}.`,
        widgets: [{ type: 'course_catalog', title: `Matching Courses (${courseFallback.totalCount})`, data: courseFallback }],
        nextContext: { ...context, lastCourseQuery: namePhrase },
        period: activePeriod,
      };
    }

    return {
      intent: 'NOT_FOUND',
      answer: `${periodNoticePrefix}No active faculty, courses, or sections matched "${namePhrase}" in ${activePeriod.label}. Try searching by Employee ID, full/partial faculty name, course code/name, student year, section, or program.`,
      widgets: [{ type: 'empty', title: 'No Matching Records', message: `No results found for "${namePhrase}" in ${activePeriod.label}.` }],
      nextContext: context,
      period: activePeriod,
    };
  }

  if (searchRes.totalCount === 1 || searchRes.exactMatchEmpId) {
    const targetId = searchRes.exactMatchEmpId || searchRes.matches[0].empId;
    const bundle = await chaniTools.getFacultyFullBundle({ empId: targetId }, activePeriod);
    const w = bundle.workload;
    return {
      intent: 'FACULTY_BUNDLE',
      answer: `${periodNoticePrefix}Retrieved complete record for **${bundle.profile.name} (${w.empId})** — ${bundle.profile.designation}, ${bundle.profile.department}.\nWorkload: **${w.assignedHours}h / ${w.targetCapacity}h** (${w.utilizationPercent}% · **${w.status}**, ${w.remainingHours}h remaining).`,
      widgets: [{ type: 'faculty_bundle', bundle }],
      nextContext: { ...context, lastFacultyEmpId: bundle.profile.empId, lastFacultyName: bundle.profile.name },
      period: activePeriod,
    };
  }

  return {
    intent: 'CLARIFY_FACULTY',
    answer: `${periodNoticePrefix}Found **${searchRes.totalCount} matching faculty members** for "${namePhrase}". Please select the exact faculty member:`,
    widgets: [{ type: 'faculty_matches', title: `Select a Faculty Member (${searchRes.totalCount} matches)`, period: searchRes.period, matches: searchRes.matches }],
    nextContext: context,
    period: activePeriod,
  };
};

module.exports = {
  detectPromptInjectionOrWriteAttempt,
  extractPeriodOverrides,
  extractEmployeeId,
  extractStudentYears,
  extractSections,
  processDeterministicQuery,
};
