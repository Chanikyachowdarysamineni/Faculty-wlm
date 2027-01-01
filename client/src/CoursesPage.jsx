import React, { useState, useMemo, useEffect, useCallback, lazy, Suspense } from 'react';
import { useAcademicPeriod } from './AcademicPeriodContext';
import API from './config';
import { fetchAllPages, authJsonHeaders } from './utils/apiFetchAll';
import { exportAsCSV, exportAsExcel } from './utils/exportUtils';
import { useToast } from './Toast';
import { FieldError } from './components/FieldError';
import { MESSAGES, formatApiError, extractFieldErrors } from './utils/messages';
import { useSharedData } from './DataContext';
import { useMobileExperience } from './utils/mobileApp';
import './CoursesPage.css';

const ManageCourseTypesModal = lazy(() => import('./ManageCourseTypesModal'));

// const PROGRAMS removed
// const COURSE_TYPES removed
// const YEARS_BTECH removed
// YEAR_OPTIONS removed

const emptyCourseForm = {
  program: '', courseType: '', year: '',
  subjectCode: '', subjectName: '', shortName: '',
  L: 0, T: 0, P: 0, C: 0,
  // 'Other' free-text companions
  programOther: '', courseTypeOther: '', yearOther: '',
  allowedSectionsText: '', // For comma-separated section strings
};

// ── CoursesPage ────────────────────────────────────────────────
const CoursesPage = ({ isAdmin = true }) => {
  const isMobile = useMobileExperience();
  const { selectedAcademicYearId, selectedSemester, selectedAcademicYear } = useAcademicPeriod();

  const { courses: contextCourses, setCourses: setContextCourses, systemConfig, setSystemConfig } = useSharedData();

  // ── Data state ──
  const [courseList, setCourseList] = useState(contextCourses || []);
  const [loadingCourses, setLoadingCourses] = useState(!contextCourses);

  // Sync shared context data to local state
  useEffect(() => {
    if (contextCourses) {
      setCourseList(contextCourses);
      setLoadingCourses(false);
    }
  }, [contextCourses]);

  // Standard base years per program
  const BASE_BTECH_YEARS = ['I', 'II', 'III', 'IV'];
  const BASE_MTECH_YEARS = ['I', 'II'];

  const activeYearsRaw = (systemConfig?.years || [])
    .filter(y => y.isActive && y.value !== 'M.Tech' && y.value !== 'Other')
    .map(y => y.value);
  const distinctCourseYears = Array.from(new Set((courseList || []).map(c => c.year).filter(y => y && y !== 'M.Tech' && y !== 'Other')));
  const allKnownYears = Array.from(new Set([...BASE_BTECH_YEARS, ...activeYearsRaw, ...distinctCourseYears]));

  // Dynamically derive year options based on program
  const getYearOptionsForProgram = (prog) => {
    const isMTech = String(prog || '').trim() === 'M.Tech';
    const base = isMTech ? BASE_MTECH_YEARS : BASE_BTECH_YEARS;
    const additional = isMTech
      ? []
      : allKnownYears.filter(y => !base.includes(y) && y !== 'M.Tech' && y !== 'Other');
    return [
      ...base.map(y => ({ value: y, label: `${y} Year` })),
      ...additional.map(y => ({ value: y, label: `${y} Year` })),
      { value: '__other__', label: 'Others' }
    ];
  };

  const DEFAULT_COURSE_TYPES = ['Mandatory', 'Department Elective', 'Open Elective', 'Minors', 'Honours'];
  const activeCourseTypes = (systemConfig?.courseTypes || [])
    .filter(c => c && c.isActive !== false)
    .map(c => typeof c === 'string' ? c : (c.value || c.name || c.label))
    .filter(Boolean);
  const distinctCourseTypes = Array.from(new Set((courseList || []).map(c => c.courseType).filter(Boolean)));
  const COURSE_TYPES = Array.from(new Set([...(activeCourseTypes.length > 0 ? activeCourseTypes : DEFAULT_COURSE_TYPES), ...distinctCourseTypes])).filter(Boolean);

  const DEFAULT_PROGRAMS = ['B.Tech', 'M.Tech'];
  const PROGRAMS = useMemo(() => {
    const configProg = (systemConfig?.programs || [])
      .filter(c => c && (typeof c === 'string' ? true : c.isActive !== false))
      .map(c => (typeof c === 'string' ? c : (c.value || c.name || c.label)))
      .filter(Boolean);
    const distinctCoursePrograms = Array.from(new Set((courseList || []).map(c => c.program).filter(Boolean)));
    return Array.from(new Set([...DEFAULT_PROGRAMS, ...configProg, ...distinctCoursePrograms])).filter(Boolean);
  }, [systemConfig?.programs, courseList]);
  const YEARS = allKnownYears.filter(y => y !== 'Other' && y !== 'M.Tech');

  // ── Filters ──
  const [activeProgram, setActiveProgram] = useState('');
  const [activeYear, setActiveYear] = useState('');
  const [search, setSearch] = useState('');

  // Keep activeProgram valid if PROGRAMS update
  useEffect(() => {
    if (PROGRAMS.length > 0 && (!activeProgram || !PROGRAMS.includes(activeProgram))) {
      setActiveProgram(PROGRAMS[0]);
    }
  }, [PROGRAMS, activeProgram]);

  // Dynamic years available for the active program
  const programYears = useMemo(() => {
    const progEffective = activeProgram || PROGRAMS[0] || 'B.Tech';
    const coursesYears = courseList
      .filter(c => c.program === progEffective || (!c.program && progEffective === (PROGRAMS[0] || 'B.Tech')))
      .map(c => c.year)
      .filter(y => y && y !== 'M.Tech');
    const distinctInProg = Array.from(new Set(coursesYears));

    let baseYears = progEffective === 'M.Tech' ? ['I', 'II'] : ['I', 'II', 'III', 'IV'];
    const combined = Array.from(new Set([...baseYears, ...distinctInProg])).filter(Boolean);
    const romanOrder = { 'I': 1, 'II': 2, 'III': 3, 'IV': 4, 'V': 5, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5 };
    return combined.sort((a, b) => (romanOrder[a] || 99) - (romanOrder[b] || 99));
  }, [courseList, activeProgram, PROGRAMS]);

  // Keep activeYear valid if programYears update
  useEffect(() => {
    if (programYears.length > 0 && !programYears.includes(activeYear)) {
      setActiveYear(programYears[0]);
    }
  }, [programYears, activeYear]);

  // ── Course modal ──
  const [showCourseModal, setShowCourseModal] = useState(false);
  const [editCourse, setEditCourse] = useState(null);
  const [courseForm, setCourseForm] = useState(emptyCourseForm);
  const [deleteCourse, setDeleteCourse] = useState(null);
  const [showManageTypes, setShowManageTypes] = useState(false);

  // ── Toast ──
  const { showToast } = useToast();
  const [courseErrors, setCourseErrors] = useState({});
  const [savingCourse, setSavingCourse] = useState(false);
  const [deletingCourse, setDeletingCourse] = useState(false);

  const authHeaders = () => ({
    ...authJsonHeaders()
  });

  // ── Fetch courses from API ──
  const fetchCourses = useCallback(async () => {
    try {
      setLoadingCourses(true);
      const data = await fetchAllPages('/deva/courses', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers: authHeaders() });
      if (data?.success && Array.isArray(data.data)) {
        setCourseList(data.data);
        setContextCourses(data.data);
      } else {
        showToast('Failed to refresh courses list');
      }
    } catch (error) {
      showToast('Error loading courses');
      console.error('Failed to fetch courses:', error);
    } finally {
      setLoadingCourses(false);
    }
  }, [setContextCourses, showToast, selectedSemester, selectedAcademicYear]);

  useEffect(() => {
    fetchCourses();
  }, [fetchCourses]);

  // Real-time synchronization
  useEffect(() => {
    const handleReload = () => {
      fetchCourses();
    };
    window.addEventListener('wlm:courses_reload', handleReload);
    return () => {
      window.removeEventListener('wlm:courses_reload', handleReload);
    };
  }, [fetchCourses]);

  // ── Re-fetch systemConfig to refresh COURSE_TYPES after modal changes or on mount ──
  const refreshSystemConfig = useCallback(async () => {
    try {
      const [resConfig, resTypes] = await Promise.allSettled([
        fetch(`${API}/deva/config`, { headers: authJsonHeaders() }),
        fetch(`${API}/deva/course-types/active`, { headers: authJsonHeaders() })
      ]);
      let updated = null;
      if (resConfig.status === 'fulfilled' && resConfig.value.ok) {
        const data = await resConfig.value.json();
        if (data.success && data.data) {
          updated = data.data;
        }
      }
      if (resTypes.status === 'fulfilled' && resTypes.value.ok) {
        const tData = await resTypes.value.json();
        if (tData.success && Array.isArray(tData.data) && tData.data.length > 0) {
          const mappedTypes = tData.data.map(t => ({
            value: t.name || t.id || t.value,
            label: t.label || t.name || t.value,
            isActive: t.isActive !== false
          }));
          updated = { ...(updated || {}), courseTypes: mappedTypes };
        }
      }
      if (updated) {
        setSystemConfig(prev => ({ ...(prev || {}), ...updated }));
      }
    } catch (err) {
      console.error('Failed to refresh system config:', err);
    }
  }, [setSystemConfig]);

  useEffect(() => {
    refreshSystemConfig();
  }, [refreshSystemConfig]);

  // ── Derived lists ──
  const filteredCourses = useMemo(() => {
    const q = search.toLowerCase();
    const romanToNum = { 'I': '1', 'II': '2', 'III': '3', 'IV': '4' };
    const numToRoman = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV' };
    const progEffective = activeProgram || PROGRAMS[0] || 'B.Tech';
    const yearEffective = activeYear || programYears[0] || 'I';
    return courseList.filter(c => {
      const progMatch = c.program === progEffective || (!c.program && progEffective === (PROGRAMS[0] || 'B.Tech'));
      const yearMatch = c.year === yearEffective ||
        romanToNum[c.year] === yearEffective ||
        numToRoman[c.year] === yearEffective;
      const searchMatch = !q ||
        (c.subjectCode && c.subjectCode.toLowerCase().includes(q)) ||
        (c.subjectName && c.subjectName.toLowerCase().includes(q)) ||
        (c.shortName && c.shortName.toLowerCase().includes(q));
      return progMatch && yearMatch && searchMatch;
    });
  }, [courseList, activeProgram, activeYear, search, PROGRAMS, programYears]);

  // Filter to show only B.Tech by default (remove M.Tech display)
  const displayCourses = useMemo(() => {
    return filteredCourses;
  }, [filteredCourses]);



  // ── Export handler ──
  const handleExport = (format) => {
    const columns = [
      { header: 'S.No.', key: 'sno' },
      { header: 'Course Code', key: 'subjectCode' },
      { header: 'Course Name', key: 'subjectName' },
      { header: 'Short Name', key: 'shortName' },
      { header: 'Course Type', key: 'courseType' },
      { header: 'L', key: 'L' },
      { header: 'T', key: 'T' },
      { header: 'P', key: 'P' },
      { header: 'C', key: 'C' },
    ];
    const rows = filteredCourses.map((c, i) => ({
      sno: i + 1,
      subjectCode: c.subjectCode,
      subjectName: c.subjectName,
      shortName: c.shortName,
      courseType: c.courseType,
      L: c.L,
      T: c.T,
      P: c.P,
      C: c.C,
    }));
    const fileName = 'courses_' + activeProgram + '_' + activeYear + '_' + Date.now();
    if (format === 'csv') {
      exportAsCSV({ fileName, columns, rows });
    } else {
      exportAsExcel({ fileName, columns, rows });
    }
  };

  // ── Course CRUD handlers ──
  const openAddCourse = () => {
    // Use first available type, or empty string if types haven't loaded yet.
    // The modal dropdown will show all loaded types; user must select one.
    const defaultType = COURSE_TYPES.length > 0 ? COURSE_TYPES[0] : '';
    setCourseForm({ ...emptyCourseForm, program: activeProgram, year: activeYear, courseType: defaultType });
    setEditCourse(null);
    setCourseErrors({});
    setShowCourseModal(true);
  };

  const openEditCourse = (c) => {
    setCourseForm({
      ...emptyCourseForm,
      ...c,
      allowedSectionsText: Array.isArray(c.allowedSections) ? c.allowedSections.join(', ') : ''
    });
    setEditCourse(c);
    setCourseErrors({});
    setShowCourseModal(true);
  };

  const saveCourse = async () => {
    const f = courseForm;
    const errs = {};

    if (!f.subjectCode || !f.subjectCode.trim()) {
      errs.subjectCode = 'Subject code is required (e.g., 22CS207).';
    }
    if (!f.shortName || !f.shortName.trim()) {
      errs.shortName = 'Short name is required (e.g., OS).';
    } else if (!editCourse && f.shortName.trim().length < 2) {
      errs.shortName = 'Short name must be at least 2 characters.';
    }
    if (!f.subjectName || !f.subjectName.trim()) {
      errs.subjectName = 'Subject name is required.';
    }
    if (f.program === '__other__' && !f.programOther.trim()) {
      errs.program = 'Please specify the program.';
    }
    if (!f.courseType || !f.courseType.trim()) {
      errs.courseType = 'Please select a course type.';
    } else if (f.courseType === '__other__' && !f.courseTypeOther.trim()) {
      errs.courseType = 'Please specify the course type.';
    }
    if (f.year === '__other__' && !f.yearOther.trim()) {
      errs.year = 'Please specify the Year / Department.';
    }
    const checkIntRange = (val, label, maxVal) => {
      if (val === undefined || val === null || val === '') return null;
      const num = Number(val);
      if (!Number.isInteger(num) || num < 0 || num > maxVal) {
        return `${label} must be a whole integer between 0 and ${maxVal}.`;
      }
      return null;
    };
    const lErr = checkIntRange(f.L, 'Lecture hours', 100);
    const tErr = checkIntRange(f.T, 'Tutorial hours', 100);
    const pErr = checkIntRange(f.P, 'Practical hours', 100);
    const cErr = checkIntRange(f.C, 'Credits', 50);
    if (lErr) errs.L = lErr;
    if (tErr) errs.T = tErr;
    if (pErr) errs.P = pErr;
    if (cErr) errs.C = cErr;

    if (Object.keys(errs).length > 0) {
      setCourseErrors(errs);
      showToast.error(MESSAGES.VALIDATION_FAILED);
      return;
    }

    setSavingCourse(true);
    setCourseErrors({});

    // Resolve 'Other' free-text values
    const resolvedProgram = f.program === '__other__' ? f.programOther.trim() || 'Other' : f.program;
    const resolvedCourseType = f.courseType === '__other__' ? f.courseTypeOther.trim() || 'Other' : f.courseType;
    const resolvedYear = f.year === '__other__' ? f.yearOther.trim() || 'Other' : f.year;
    const payload = {
      program: resolvedProgram,
      courseType: resolvedCourseType,
      year: resolvedYear,
      subjectCode: f.subjectCode.trim().toUpperCase(),
      subjectName: f.subjectName.trim(),
      shortName: f.shortName.trim(),
      L: Math.max(0, Number(f.L) || 0),
      T: Math.max(0, Number(f.T) || 0),
      P: Math.max(0, Number(f.P) || 0),
      C: Math.max(0, Number(f.C) || 0),
      academicYear: selectedAcademicYear || '',
      semester: selectedSemester || 'ODD',
      allowedSections: f.allowedSectionsText
        ? f.allowedSectionsText.split(',').map(s => s.trim()).filter(Boolean)
        : []
    };
    try {
      // Build URL with academic period query params so the server middleware can resolve context
      const qp = new URLSearchParams();
      if (selectedAcademicYearId) qp.set('academicYearId', selectedAcademicYearId);
      if (selectedSemester) qp.set('semester', selectedSemester);
      const qs = qp.toString() ? `?${qp.toString()}` : '';
      const baseUrl = editCourse ? `${API}/deva/courses/${editCourse.id}` : `${API}/deva/courses`;
      const res = await fetch(
        `${baseUrl}${qs}`,
        {
          method: editCourse ? 'PUT' : 'POST',
          headers: authHeaders(),
          body: JSON.stringify(payload)
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        const fieldErrs = extractFieldErrors(data);
        if (data.message && data.message.toLowerCase().includes('already exists')) {
          fieldErrs.subjectCode = data.message;
        }
        setCourseErrors(fieldErrs);
        showToast.error(formatApiError(data, 'Could not save course.'));
        return;
      }

      // Refresh the course list from server to ensure consistency
      await fetchCourses();
      window.dispatchEvent(new CustomEvent('wlm:courses_reload'));
      window.dispatchEvent(new CustomEvent('wlm:workloads_reload'));
      window.dispatchEvent(new CustomEvent('wlm:allocations_reload'));
      showToast.success(editCourse ? MESSAGES.COURSE_UPDATE_SUCCESS : MESSAGES.COURSE_SAVE_SUCCESS);
      setShowCourseModal(false);
      setCourseForm({ ...emptyCourseForm });
      setEditCourse(null);
      setCourseErrors({});
    } catch (error) {
      showToast.error(formatApiError(error, MESSAGES.NETWORK_ERROR));
      console.error('Error saving course:', error);
    } finally {
      setSavingCourse(false);
    }
  };

  const confirmDeleteCourse = async () => {
    if (!deleteCourse) return;
    setDeletingCourse(true);
    try {
      const res = await fetch(`${API}/deva/courses/${deleteCourse.id}`, {
        method: 'DELETE',
        headers: authHeaders()
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast.error(formatApiError(data, 'Could not delete course.'));
        return;
      }

      // Refresh the course list from server
      await fetchCourses();
      window.dispatchEvent(new CustomEvent('wlm:courses_reload'));
      window.dispatchEvent(new CustomEvent('wlm:workloads_reload'));
      window.dispatchEvent(new CustomEvent('wlm:allocations_reload'));
      showToast.success(MESSAGES.COURSE_DELETE_SUCCESS);
      setDeleteCourse(null);
    } catch (error) {
      showToast.error(formatApiError(error, MESSAGES.NETWORK_ERROR));
      console.error('Error deleting course:', error);
    } finally {
      setDeletingCourse(false);
    }
  };

  // ── helpers ──
  const courseCredits = (courseId) =>
    courseList.find(c => c.id === +courseId)?.C ?? '—';

  const colCount = isAdmin ? 10 : 9;

  if (loadingCourses) {
    return <div className="cp-wrapper"><div className="cp-empty-state">Loading courses…</div></div>;
  }

  // ═══════════════════════════════════════════
  return (
    <div className="cp-wrapper">

      {/* ── Page topbar ── */}
      <div className="cp-topbar">
        <div className="cp-topbar-left">
          <h2 className="cp-heading">Courses</h2>
          <span className="cp-count-badge">{courseList.length} total</span>
        </div>
        <div className="cp-topbar-right">
          <div className="cp-search-wrap">
            <svg className="cp-search-icon" xmlns="http://www.w3.org/2000/svg" width="14" height="14"
              viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
              strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              className="cp-search"
              placeholder="Search code, name, short name…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            {search && <button className="cp-search-clear" onClick={() => setSearch('')}>✕</button>}
          </div>
          {isAdmin && (
            <div className="cp-export-buttons">
              <button className="cp-btn cp-export-csv" onClick={() => handleExport('csv')} title="Export filtered courses as CSV">CSV</button>
              <button className="cp-btn cp-export-excel" onClick={() => handleExport('excel')} title="Export filtered courses as Excel">Excel</button>
            </div>
          )}
        </div>
      </div>

      {/* ── Program tabs ── */}
      <div className="cp-program-tabs">
        {PROGRAMS.map(p => (
          <button
            key={p}
            className={`cp-prog-tab${activeProgram === p ? ' active' : ''}`}
            onClick={() => { setActiveProgram(p); setSearch(''); }}
          >
            {p}
            <span className="cp-prog-count">
              {courseList.filter(c => c.program === p || (!c.program && p === PROGRAMS[0])).length}
            </span>
          </button>
        ))}
      </div>

      {/* ── Program year tabs ── */}
      <div className="cp-year-tabs">
        {programYears.map(y => {
          const romanToNum = { 'I': '1', 'II': '2', 'III': '3', 'IV': '4' };
          const numToRoman = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV' };
          const cnt = courseList.filter(
            c => (c.program === activeProgram || (!c.program && activeProgram === PROGRAMS[0])) &&
              (c.year === y || romanToNum[c.year] === y || numToRoman[c.year] === y)
          ).length;
          return (
            <button
              key={y}
              className={`cp-year-tab${activeYear === y ? ' active' : ''}`}
              onClick={() => { setActiveYear(y); setSearch(''); }}
            >
              <span className="cp-year-tab-label">{y} Year</span>
              {cnt > 0 && <span className="cp-year-tab-badge">{cnt}</span>}
            </button>
          );
        })}
      </div>

      {/* ════════════════════════════════════════
          SECTION 1 — Fixed Curriculum
      ════════════════════════════════════════ */}
      <div className="cp-section">
        <div className="cp-section-header">
          <div className="cp-section-meta">
            <span className="cp-badge cp-badge-fixed">📌 Fixed Curriculum</span>
            <span className="cp-section-sub">
              {activeProgram}
              {` · ${activeYear} Year`}
              {` · ${filteredCourses.length} course${filteredCourses.length !== 1 ? 's' : ''}`}
            </span>
          </div>
          {isAdmin && (
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <button className="cp-btn" onClick={() => setShowManageTypes(true)} style={{ background: '#f8f9fa', color: '#1a73e8', border: '1px solid #dadce0' }}>
                <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px' }}>
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                </svg>
                Manage Course Types
              </button>
              <button className="cp-btn cp-btn-add" onClick={openAddCourse}>
                <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Add Course
              </button>
            </div>
          )}
        </div>

        {isMobile ? (
          <div className="nm-card-list">
            {displayCourses.length === 0 ? (
              <div className="nm-card" style={{ textAlign: 'center', color: '#64748b', padding: '24px' }}>
                No courses found for {activeProgram} {activeYear} Year
              </div>
            ) : filteredCourses.map((c, i) => (
              <div key={c.id} className="nm-card">
                <div className="nm-card-head">
                  <div className="nm-card-title-wrap">
                    <div className="nm-card-sub" style={{ marginBottom: '4px' }}>
                      <span className="nm-badge nm-badge-indigo">{c.subjectCode}</span>
                      {c.shortName && <span className="nm-badge nm-badge-slate">{c.shortName}</span>}
                      <span>#{i + 1}</span>
                    </div>
                    <h4 className="nm-card-title">{c.subjectName}</h4>
                  </div>
                  <span className="nm-badge nm-badge-amber">{c.courseType || 'Core'}</span>
                </div>

                <div className="nm-metrics-grid">
                  <div className="nm-metric-tile">
                    <span className="nm-metric-label">Lecture (L)</span>
                    <span className="nm-metric-val">{c.L}</span>
                  </div>
                  <div className="nm-metric-tile">
                    <span className="nm-metric-label">Tutorial (T)</span>
                    <span className="nm-metric-val">{c.T}</span>
                  </div>
                  <div className="nm-metric-tile">
                    <span className="nm-metric-label">Practical (P)</span>
                    <span className="nm-metric-val">{c.P}</span>
                  </div>
                  <div className="nm-metric-tile">
                    <span className="nm-metric-label">Credits (C)</span>
                    <span className="nm-metric-val">{c.C}</span>
                  </div>
                </div>

                {isAdmin && (
                  <div className="nm-card-actions">
                    <button type="button" className="nm-action-btn nm-action-edit" onClick={() => openEditCourse(c)}>
                      ✎ Edit Course
                    </button>
                    <button type="button" className="nm-action-btn nm-action-delete" onClick={() => setDeleteCourse(c)}>
                      ✕ Delete
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
        <div className="cp-table-wrap">
          <table className="cp-table">
            <thead>
              <tr>
                <th className="cp-th-sno">S.No.</th>
                <th>Course Code</th>
                <th>Course Name</th>
                <th>Course Short Name</th>
                <th>Course Type</th>
                <th className="cp-th-num">L</th>
                <th className="cp-th-num">T</th>
                <th className="cp-th-num">P</th>
                <th className="cp-th-num cp-th-c">C</th>
                {isAdmin && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {displayCourses.length === 0 ? (
                <tr><td colSpan={colCount} className="cp-td-empty">No courses found for {activeProgram} {activeYear} Year</td></tr>
              ) : filteredCourses.map((c, i) => (
                <tr key={c.id} className={i % 2 === 0 ? 'cp-tr-even' : 'cp-tr-odd'}>
                  <td className="cp-td-sno">{i + 1}</td>
                  <td className="cp-td-code">{c.subjectCode}</td>
                  <td className="cp-td-name">{c.subjectName}</td>
                  <td><span className="cp-short-pill">{c.shortName}</span></td>
                  <td>{c.courseType}</td>
                  <td className="cp-td-num">{c.L}</td>
                  <td className="cp-td-num">{c.T}</td>
                  <td className="cp-td-num">{c.P}</td>
                  <td className="cp-td-num cp-td-c">{c.C}</td>
                  {isAdmin && (
                    <td>
                      <div className="cp-actions">
                        <button className="cp-action cp-edit-btn" onClick={() => openEditCourse(c)}>✎ Edit</button>
                        <button className="cp-action cp-del-btn" onClick={() => setDeleteCourse(c)}>✕ Del</button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </div>

      {/* ════════════════════════════════════════
          MODAL — Add / Edit Course
      ════════════════════════════════════════ */}
      {showCourseModal && (
        <div className="cp-overlay" onClick={() => setShowCourseModal(false)}>
          <div className="cp-modal" onClick={e => e.stopPropagation()}>
            <div className="cp-modal-head">
              <h3>{editCourse ? 'Edit Course' : 'Add New Course'}</h3>
              <button className="cp-modal-x" onClick={() => setShowCourseModal(false)}>✕</button>
            </div>
            <div className="cp-modal-body">
              <div className="cp-form-grid">
                {/* Program */}
                <div className="cp-fg">
                  <label>Program</label>
                  <select value={courseForm.program}
                    onChange={e => {
                      const newProg = e.target.value;
                      const validYears = newProg === 'M.Tech' ? BASE_MTECH_YEARS : BASE_BTECH_YEARS;
                      setCourseForm(p => ({
                        ...p,
                        program: newProg,
                        year: validYears.includes(p.year) ? p.year : validYears[0]
                      }));
                    }}>
                    {PROGRAMS.map(pr => <option key={pr}>{pr}</option>)}
                    <option value="__other__">Other…</option>
                  </select>
                  {courseForm.program === '__other__' && (
                    <input
                      className="cp-other-input"
                      placeholder="Type program name…"
                      value={courseForm.programOther}
                      onChange={e => setCourseForm(p => ({ ...p, programOther: e.target.value }))}
                    />
                  )}
                </div>
                {/* Course Type */}
                <div className="cp-fg">
                  <label>Course Type *</label>
                  <select
                    value={courseForm.courseType}
                    aria-invalid={!!courseErrors.courseType}
                    onChange={e => {
                      setCourseForm(p => ({ ...p, courseType: e.target.value }));
                      if (courseErrors.courseType) setCourseErrors(prev => ({ ...prev, courseType: '' }));
                    }}
                  >
                    {COURSE_TYPES.length === 0 && (
                      <option value="">— No types configured (use Manage Course Types) —</option>
                    )}
                    {COURSE_TYPES.length > 0 && !courseForm.courseType && (
                      <option value="">— Select course type —</option>
                    )}
                    {Array.from(new Set([
                      ...COURSE_TYPES,
                      ...(courseForm.courseType && courseForm.courseType !== '__other__' ? [courseForm.courseType] : [])
                    ])).map(t => <option key={t} value={t}>{t}</option>)}
                    <option value="__other__">Other…</option>
                  </select>
                  {courseForm.courseType === '__other__' && (
                    <input
                      className="cp-other-input"
                      placeholder="Type course type…"
                      value={courseForm.courseTypeOther}
                      onChange={e => setCourseForm(p => ({ ...p, courseTypeOther: e.target.value }))}
                    />
                  )}
                  <FieldError error={courseErrors.courseType} />
                </div>
                {/* Year */}
                <div className="cp-fg">
                  <label>Year</label>
                  <select value={courseForm.year}
                    onChange={e => setCourseForm(p => ({ ...p, year: e.target.value }))}>
                    {getYearOptionsForProgram(courseForm.program).map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                  {courseForm.year === '__other__' && (
                    <input
                      className="cp-other-input"
                      placeholder="Type Year / Department…"
                      value={courseForm.yearOther}
                      onChange={e => setCourseForm(p => ({ ...p, yearOther: e.target.value }))}
                    />
                  )}
                  <FieldError error={courseErrors.year} />
                </div>
                {/* Subject Code */}
                <div className="cp-fg">
                  <label>Subject Code *</label>
                  <input
                    value={courseForm.subjectCode}
                    placeholder="e.g. 22CS207"
                    aria-invalid={!!courseErrors.subjectCode}
                    onChange={e => {
                      setCourseForm(p => ({ ...p, subjectCode: e.target.value }));
                      if (courseErrors.subjectCode) setCourseErrors(prev => ({ ...prev, subjectCode: '' }));
                    }}
                  />
                  <FieldError error={courseErrors.subjectCode} />
                </div>
                {/* Short Name */}
                <div className="cp-fg">
                  <label>Short Name *</label>
                  <input
                    value={courseForm.shortName}
                    placeholder="e.g. OS"
                    aria-invalid={!!courseErrors.shortName}
                    onChange={e => {
                      setCourseForm(p => ({ ...p, shortName: e.target.value }));
                      if (courseErrors.shortName) setCourseErrors(prev => ({ ...prev, shortName: '' }));
                    }}
                  />
                  <FieldError error={courseErrors.shortName} />
                </div>
                {/* Subject Name — full width */}
                <div className="cp-fg cp-fg-full">
                  <label>Subject Name *</label>
                  <input
                    value={courseForm.subjectName}
                    placeholder="e.g. Operating Systems"
                    aria-invalid={!!courseErrors.subjectName}
                    onChange={e => {
                      setCourseForm(p => ({ ...p, subjectName: e.target.value }));
                      if (courseErrors.subjectName) setCourseErrors(prev => ({ ...prev, subjectName: '' }));
                    }}
                  />
                  <FieldError error={courseErrors.subjectName} />
                </div>
                {/* L */}
                <div className="cp-fg">
                  <label>L — Lecture hrs</label>
                  <input
                    type="number"
                    min="0"
                    value={courseForm.L}
                    aria-invalid={!!courseErrors.L}
                    onChange={e => {
                      setCourseForm(p => ({ ...p, L: e.target.value }));
                      if (courseErrors.L) setCourseErrors(prev => ({ ...prev, L: '' }));
                    }}
                  />
                  <FieldError error={courseErrors.L} />
                </div>
                {/* T */}
                <div className="cp-fg">
                  <label>T — Tutorial hrs</label>
                  <input
                    type="number"
                    min="0"
                    value={courseForm.T}
                    aria-invalid={!!courseErrors.T}
                    onChange={e => {
                      setCourseForm(p => ({ ...p, T: e.target.value }));
                      if (courseErrors.T) setCourseErrors(prev => ({ ...prev, T: '' }));
                    }}
                  />
                  <FieldError error={courseErrors.T} />
                </div>
                {/* P */}
                <div className="cp-fg">
                  <label>P — Practical hrs</label>
                  <input
                    type="number"
                    min="0"
                    value={courseForm.P}
                    aria-invalid={!!courseErrors.P}
                    onChange={e => {
                      setCourseForm(p => ({ ...p, P: e.target.value }));
                      if (courseErrors.P) setCourseErrors(prev => ({ ...prev, P: '' }));
                    }}
                  />
                  <FieldError error={courseErrors.P} />
                </div>
                {/* C — fixed but editable in curriculum */}
                <div className="cp-fg">
                  <label>C — Credits <span className="cp-label-note">(fixed)</span></label>
                  <input
                    type="number"
                    min="0"
                    value={courseForm.C}
                    aria-invalid={!!courseErrors.C}
                    onChange={e => {
                      setCourseForm(p => ({ ...p, C: e.target.value }));
                      if (courseErrors.C) setCourseErrors(prev => ({ ...prev, C: '' }));
                    }}
                  />
                  <FieldError error={courseErrors.C} />
                </div>
              </div>
            </div>
            <div className="cp-modal-foot">
              <button
                type="button"
                className="cp-btn cp-btn-cancel"
                disabled={savingCourse}
                onClick={() => setShowCourseModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-save"
                disabled={savingCourse}
                onClick={saveCourse}
              >
                {savingCourse ? 'Saving...' : (editCourse ? 'Save Changes' : 'Add Course')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Course confirm ── */}
      {deleteCourse && (
        <div className="cp-overlay" onClick={() => !deletingCourse && setDeleteCourse(null)}>
          <div className="cp-modal cp-modal-confirm" onClick={e => e.stopPropagation()}>
            <div className="cp-modal-head">
              <h3>Delete Course</h3>
              <button className="cp-modal-x" disabled={deletingCourse} onClick={() => setDeleteCourse(null)}>✕</button>
            </div>
            <p className="cp-confirm-text">
              Remove <strong>{deleteCourse.subjectName}</strong> ({deleteCourse.subjectCode}) and all its workload sessions? This cannot be undone.
            </p>
            <div className="cp-modal-foot">
              <button
                type="button"
                className="cp-btn cp-btn-cancel"
                disabled={deletingCourse}
                onClick={() => setDeleteCourse(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="cp-btn cp-btn-danger"
                disabled={deletingCourse}
                onClick={confirmDeleteCourse}
              >
                {deletingCourse ? 'Deleting...' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showManageTypes && (
        <Suspense fallback={null}>
          <ManageCourseTypesModal onClose={() => { setShowManageTypes(false); refreshSystemConfig(); fetchCourses(); }} />
        </Suspense>
      )}
    </div>
  );
};

export default CoursesPage;

