/**
 * AllocationPage.jsx
 *
 * Faculty Workload Allocation Grid
 *  - Rows  = Course × Type (L / T / P) × sub-rows (L = 1 row; T & P = 4 rows)
 *  - Cols  = Sections (dynamic, admin can add)
 *  - Workload Page is the source of truth for assigned faculty & capacity
 */

import React, { useState, useMemo, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { useAcademicPeriod } from './AcademicPeriodContext';
import GlobalPeriodSelector from './components/GlobalPeriodSelector';
import API from './config';
import './AllocationPage.css';
import { useToast } from './Toast';
import { exportAsCSV, exportAsExcel, exportAsPDF } from './utils/exportUtils';
import { fetchAllPages, fetchJsonWithRetry, authJsonHeaders } from './utils/apiFetchAll';

const CourseMainFacultyExportModal = lazy(() => import('./components/CourseMainFacultyExportModal'));
import { useSharedData } from './DataContext';
import wsClient from './utils/WebSocketClient';
import {
  DEFAULT_SECTIONS,
  fetchSectionsConfig} from './utils/sectionsApi';
import { refetchAllocationData, validateAllocation } from './utils/allocationHelpers';
import { isTaOnlyDesignation } from './utils/designationHelpers';

// -- Constants -----------------------------------------------------------------
// PROGRAMS removed
// YEARS_BTECH removed

const TYPE_LABEL = { L: 'Lecture', T: 'Tutorial', P: 'Practical' };

/**
 * Sub-row count per type:
 *  L → always 1 row  (single main-faculty slot)
 *  T → always 4 rows (if course has tutorial hours)
 *  P → always 4 rows (if course has practical hours)
 *  Returns 0 when the course has no hours for that type (skips the block).
 */
const typeRowCount = (course, type) => {
  const n = Number(course[type] || 0);
  if (n <= 0) return 0;
  if (type === 'L') return 1;
  return 4; // T and P always get 4 rows
};

const authHeader = () => ({
  ...authJsonHeaders()});

// -- CellPicker ----------------------------------------------------------------
// ENHANCED: UI Constraints for Allocation Rules
//  - R1 (rowIdx=0) in L/T/P: READ-ONLY, auto-populated from Workload Page (source of truth)
//  - R2, R3, R4 (rowIdx >= 1): Only allow Supporting Faculty or TA
//  - Lock badges show which slots are auto-filled or workload-driven
const CellPicker = ({
  courseId,
  section,
  type,
  rowIdx,
  empId,
  isAuto,
  isAdmin,
  onSelect,
  facultyStatusMap = {},
  facultyList = [],
  mainFacultyMap = {},
  taWorkloadMap = {},
  workloads = [],
  yearKey = ''
}) => {
  const [open,       setOpen]       = useState(false);
  const [search,     setSearch]     = useState('');
  const [alignRight, setAlignRight] = useState(false);
  const wrapRef = useRef(null);

  // RULE 1: R1 across L, T, and P is locked if Main Faculty is assigned in Workload
  const mainKey = `${courseId}__${section}`;
  const isMainAssigned = !!mainFacultyMap[mainKey]?.empId || workloads.some(w =>
    w.facultyRole === 'Main Faculty' &&
    String(w.courseId) === String(courseId) &&
    String(w.section) === String(section) &&
    w.allocationStatus !== 'CANCELLED'
  );
  const isR1Locked = rowIdx === 0 && isMainAssigned;

  // RULE 2: TA-driven slots are locked (R2-R4 auto-assigned from workload)
  const taLockKey = `${courseId}__${section}__${type}__${rowIdx}`;
  const isTALocked = !!taWorkloadMap[taLockKey] && (empId === taWorkloadMap[taLockKey] || !empId);
  const isLocked = isR1Locked || isTALocked;

  useEffect(() => {
    if (!open) return;
    if (wrapRef.current) {
      const rect = wrapRef.current.getBoundingClientRect();
      setAlignRight(rect.left + 320 > window.innerWidth - 12);
    }
    const close = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
        setSearch('');
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const filtered = useMemo(() =>
    facultyList.filter(f => {
      const textMatch =
        !search ||
        f.name.toLowerCase().includes(search.toLowerCase()) ||
        f.empId.includes(search);
      if (!textMatch) return false;

      // RULE: When assigning R1 (rowIdx === 0), exclude only TA-only designations (where Main Faculty Mode is OFF).
      if (rowIdx === 0 && isTaOnlyDesignation(f)) {
        return false;
      }

      // Prevent picking the same faculty in R2-R4 if already assigned as Main Faculty (R1)
      if (rowIdx >= 1 && mainFacultyMap[mainKey]?.empId && f.empId === mainFacultyMap[mainKey].empId && f.empId !== empId) {
        return false;
      }

      // R2-R4: Both Regular Faculty and TAs/Instructors are eligible!
      // (No restriction needed here since both categories can be allocated to R2-R4)

      const capacity = Number(f.capacity);
      const info = facultyStatusMap[f.empId] || {
        capacity: capacity,
        assignedHours: 0,
        remaining: capacity};
      const hasCapacity = (info.remaining || 0) > 0;
      const isCurrent = f.empId === empId;
      return hasCapacity || isCurrent;
    }),
  [search, empId, facultyStatusMap, facultyList, rowIdx]);

  const chosen = facultyList.find(f => f.empId === empId);
  const shortN = chosen ? chosen.name.trim().split(/\s+/).slice(-2).join(' ') : (empId || '');

  const getStatusText = (emp) => {
    const capacity = Number(emp.capacity);
    const info = facultyStatusMap[emp.empId] || {
      capacity: capacity,
      assignedHours: 0,
      remaining: capacity};
    if ((info.assignedHours || 0) > (info.capacity || 0)) return { label: 'Overloaded', tone: 'over' };
    if ((info.remaining || 0) <= 0) return { label: 'Fully Loaded', tone: 'full' };
    return { label: 'Available', tone: 'available' };
  };

  const getLockBadge = () => {
    if (isR1Locked) {
      return { icon: '🔒', title: 'R1 is locked from Workload Page (Main Faculty).' };
    }
    if (isTALocked) return { icon: '🔒', title: 'This TA slot is locked from Workload Page assignment.' };
    return null;
  };
  const lockBadge = getLockBadge();

  if (!isAdmin || isLocked) {
    return (
      <div
        className={`ap-cell-readonly${isAuto ? ' ap-cell-is-auto' : ''}${isLocked ? ' ap-cell-locked' : ''}`}
        title={lockBadge ? lockBadge.title : (chosen ? chosen.name : 'No assignment')}
      >
        {shortN || <span className="ap-cell-dash">—</span>}
        {isAuto && <span className="ap-auto-badge" title="Auto-filled from Workload Page">✓</span>}
        {lockBadge && <span className="ap-lock-icon" title={lockBadge.title}>{lockBadge.icon}</span>}
      </div>
    );
  }

  return (
    <div ref={wrapRef} className={`ap-cell-wrap${isAuto ? ' ap-cell-is-auto' : ''}`}>
      <div
        className={`ap-cell-display${chosen ? ' ap-cell-filled' : ''}`}
        onClick={() => setOpen(o => !o)}
        title={chosen ? chosen.name : 'Click to assign faculty'}
      >
        {chosen
          ? <span className="ap-cell-name">{shortN}</span>
          : <span className="ap-cell-empty">—</span>}
        {isAuto && <span className="ap-auto-badge" title="Auto-filled from Workload Page">✓</span>}
      </div>

      {open && (
        <div className={`ap-dropdown${alignRight ? ' ap-dropdown-right' : ''}`}>
          <div className="ap-dd-close-mobile">
            <span>Select Faculty ({section})</span>
            <button type="button" onClick={() => { setOpen(false); setSearch(''); }}>Close ✕</button>
          </div>
          <input
            autoFocus
            className="ap-dd-search"
            placeholder="Search name or ID…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <div className="ap-dd-list">
            <div
              className="ap-dd-item ap-dd-clear"
              onClick={() => { onSelect(''); setOpen(false); setSearch(''); }}
            >
              ✕ Clear
            </div>
            {filtered.map(f => (
              <div
                key={f.empId}
                className={`ap-dd-item${f.empId === empId ? ' ap-dd-selected' : ''}`}
                onClick={() => { onSelect(f.empId); setOpen(false); setSearch(''); }}
                title={`${f.name} | ${f.empId} | ${f.designation || 'Faculty'}`}
              >
                <span className="ap-dd-name">{f.name}</span>
                <span className="ap-dd-id" style={{ margin: '0 4px', color: '#6b7280' }}>| {f.empId} |</span>
                <span className="ap-dd-desig" style={{ fontSize: '11px', color: '#4b5563', marginRight: '6px' }}>{f.designation || 'Faculty'}</span>
                <span className={`ap-dd-status ap-dd-status-${getStatusText(f).tone}`}>{getStatusText(f).label}</span>
              </div>
            ))}
            {filtered.length === 0 && (
              <div className="ap-dd-empty">No faculty match "{search}"</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};



// -- AllocationPage -------------------------------------------------------------
const AllocationPage = ({ isAdmin = true }) => {
  const { selectedAcademicYearId, selectedSemester, selectedAcademicYear } = useAcademicPeriod();

  const { faculty: contextFaculty, courses: contextCourses, systemConfig} = useSharedData();

  const DEFAULT_PROGRAMS = ['B.Tech', 'M.Tech'];
  const BASE_BTECH_YEARS = ['I', 'II', 'III', 'IV'];
  const BASE_MTECH_YEARS = ['I', 'II'];

  const PROGRAMS = useMemo(() => {
    const configProg = (systemConfig?.programs || [])
      .filter(c => c && (typeof c === 'string' ? true : c.isActive !== false))
      .map(c => (typeof c === 'string' ? c : (c.value || c.name || c.label)))
      .filter(Boolean);
    const courseProg = (contextCourses || []).map(c => c.program).filter(Boolean);
    return Array.from(new Set([...DEFAULT_PROGRAMS, ...configProg, ...courseProg])).filter(Boolean);
  }, [systemConfig?.programs, contextCourses]);
  
  const [allocations,   setAllocations]   = useState([]);
  const [allocMap,      setAllocMap]      = useState({});
  const [activeProgram, setActiveProgram] = useState('');
  const [activeYear,    setActiveYear]    = useState('');
  const [sectionsConfig, setSectionsConfig] = useState({});

  const displayYears = useMemo(() => {
    const isMTech = activeProgram === 'M.Tech';
    const baseYears = isMTech ? BASE_MTECH_YEARS : BASE_BTECH_YEARS;
    const inProg = Array.from(
      new Set(
        (contextCourses || [])
          .filter(c => c.program === activeProgram)
          .map(c => c.year)
          .filter(Boolean)
      )
    );
    const inSections = Object.keys(sectionsConfig || {})
      .filter(k => isMTech ? k.startsWith('M.Tech_') : (!k.includes('_') || k.startsWith('B.Tech_')))
      .map(k => k.includes('_') ? k.split('_')[1] : k)
      .filter(Boolean);

    const romanOrder = { 'I': 1, 'II': 2, 'III': 3, 'IV': 4, 'V': 5, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5 };
    return Array.from(new Set([...baseYears, ...inProg, ...inSections])).sort((a, b) => {
      return (romanOrder[a] || 99) - (romanOrder[b] || 99);
    });
  }, [activeProgram, contextCourses, sectionsConfig]);

  useEffect(() => {
    if (PROGRAMS.length > 0 && (!activeProgram || !PROGRAMS.includes(activeProgram))) {
      setActiveProgram(prev => (prev === PROGRAMS[0] ? prev : PROGRAMS[0]));
    }
  }, [PROGRAMS, activeProgram]);

  useEffect(() => {
    if (displayYears.length > 0 && (!activeYear || !displayYears.includes(activeYear))) {
      setActiveYear(prev => (prev === displayYears[0] ? prev : displayYears[0]));
    }
  }, [displayYears, activeYear]);

  const [sections,      setSections]      = useState([]);
  const [loading,       setLoading]       = useState(true);
  const [saving,        setSaving]        = useState(false);
  const [unsaved,       setUnsaved]       = useState(false);
  const { showToast } = useToast();
  const [lastSyncedAt,  setLastSyncedAt]  = useState(null);
  const [facultyList, setFacultyList] = useState([]);
  const [courseList, setCourseList] = useState([]);
  const persistTimersRef = useRef({});

  // Sync shared context data to local state
  useEffect(() => {
    if (contextFaculty && contextFaculty.length > 0) {
      setFacultyList(contextFaculty);
    }
    if (contextCourses && contextCourses.length > 0) {
      setCourseList(contextCourses);
    }
  }, [contextFaculty, contextCourses]);

  // Fallback: Fetch courses and faculty directly if shared context is not populated
  const refreshMasterLists = useCallback(async (forceFaculty = false) => {
    if (!contextCourses || contextCourses.length === 0) {
      try {
        const res = await fetchAllPages('/deva/courses', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers: authHeader() });
        if (res?.success && Array.isArray(res.data)) {
          setCourseList(res.data);
        }
      } catch (e) {}
    }
    if (forceFaculty || !contextFaculty || contextFaculty.length === 0) {
      try {
        const res = await fetchAllPages('/deva/faculty', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers: authHeader() });
        if (res?.success && Array.isArray(res.data)) {
          setFacultyList(res.data);
        }
      } catch (e) {}
    }
  }, [contextCourses, contextFaculty, selectedSemester, selectedAcademicYear]);

  useEffect(() => {
    refreshMasterLists(false);
  }, [refreshMasterLists]);

  useEffect(() => {
    const onDesigReload = () => refreshMasterLists(true);
    window.addEventListener('wlm:designations_reload', onDesigReload);
    return () => window.removeEventListener('wlm:designations_reload', onDesigReload);
  }, [refreshMasterLists]);

  // yearKey must be defined before any hook that uses it
  const effectiveProg = activeProgram || PROGRAMS[0] || 'B.Tech';
  const effectiveYear = activeYear || displayYears[0] || 'I';
  const yearKey = effectiveProg === 'B.Tech' ? effectiveYear : `${effectiveProg}_${effectiveYear}`;
  const workloadYearQuery = effectiveProg === 'M.Tech' ? effectiveYear : yearKey;

  const matchesActiveYear = useCallback((wYear, wProg) => {
    if (!wYear) return false;
    if (effectiveProg === 'M.Tech') {
      if (wProg && wProg !== 'M.Tech') return false;
      return wYear === yearKey || wYear === effectiveYear;
    }
    return wYear === yearKey;
  }, [effectiveProg, effectiveYear, yearKey]);

  const markSynced = useCallback(() => setLastSyncedAt(new Date()), []);

  const formatSyncedAt = useCallback((date) => {
    if (!date) return 'Not synced yet';
    return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }, []);

  // Workloads for auto-populating faculty details
  const [workloads, setWorkloads] = useState([]);
  const [workloadsLoading, setWorkloadsLoading] = useState(false);
  const [showMainFacultyExportModal, setShowMainFacultyExportModal] = useState(false);
  const fetchWorkloads = useCallback(async () => {
    setWorkloadsLoading(true);
    try {
      const result = await fetchAllPages('/deva/workloads', { year: workloadYearQuery, semester: selectedSemester, academicYear: selectedAcademicYear }, { headers: authHeader() });
      if (!result.success) {
        setWorkloads([]);
        console.error('Failed to fetch workloads:', result.message);
        return { success: false, message: result.message || 'Failed to load workloads.' };
      }
      
      // Ensure we have an array of workloads
      const workloadData = Array.isArray(result.data) ? result.data : [];
      setWorkloads(workloadData);
      
      // M-3 FIX: Removed production console.log that dumped all workload data on every fetch
      return { success: true };
    } catch (error) {
      setWorkloads([]);
      return { success: false, message: error.message || 'Failed to load workloads.' };
    } finally {
      setWorkloadsLoading(false);
    }
  }, [workloadYearQuery, selectedSemester, selectedAcademicYear]);

  // Main faculty mapping for auto-fill (from backend)
  const [mainFacultyMap, setMainFacultyMap] = useState({});
  const fetchMainFaculty = useCallback(async () => {
    try {
      const qp = new URLSearchParams({ year: workloadYearQuery });
      if (selectedSemester) qp.set('semester', selectedSemester);
      if (selectedAcademicYear) qp.set('academicYear', selectedAcademicYear);
      const url = `${API}/deva/workloads/main-faculty?${qp.toString()}`;
      const result = await fetchJsonWithRetry(url, { headers: authHeader() });
      if (!result.success || !result.data?.success) {
        setMainFacultyMap({});
        return { success: false, message: result.message || result.data?.message || 'Failed to load main faculty map.' };
      }
      setMainFacultyMap(result.data.data || {});
      return { success: true };
    } catch {
      setMainFacultyMap({});
      return { success: false, message: 'Failed to load main faculty map.' };
    }
  }, [workloadYearQuery, selectedSemester, selectedAcademicYear]);


  const loadSectionsConfig = useCallback(async () => {
    try {
      const cfg = await fetchSectionsConfig(selectedAcademicYear, selectedSemester);
      setSectionsConfig(cfg || {});
    } catch {
      setSectionsConfig({});
    }
  }, [selectedAcademicYear, selectedSemester]);

  useEffect(() => { loadSectionsConfig(); }, [loadSectionsConfig]);

  const yearCourses = useMemo(() => {
    const romanToNum = { 'I': '1', 'II': '2', 'III': '3', 'IV': '4' };
    const numToRoman = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV' };
    const curProg = activeProgram || PROGRAMS[0] || 'B.Tech';
    const curYear = activeYear || displayYears[0] || 'I';
    return courseList.filter(c => {
      const progMatch = c.program === curProg || (!c.program && curProg === 'B.Tech');
      const yearMatch = c.year === curYear || 
                        romanToNum[c.year] === curYear || 
                        numToRoman[c.year] === curYear;
      return progMatch && yearMatch;
    });
  }, [activeProgram, activeYear, courseList, PROGRAMS, displayYears]);

  // Maps `courseId__section__T__rowIdx` / `__P__rowIdx` -> empId for TA workloads with allocationRow
  const taWorkloadMap = useMemo(() => {
    const m = {};
    const taWorkloads = workloads.filter(w => w.facultyRole === 'TA' && w.allocationStatus !== 'CANCELLED');
    
    taWorkloads.forEach(w => {
      if (w.allocationRow != null && w.empId) {
        const rowIdx = Number(w.allocationRow);
        const course = yearCourses.find(c => String(c.id || c.courseId) === String(w.courseId));
        if (!course || rowIdx < 1 || rowIdx > 3) return;

        if (Number(course.T || 0) > 0) {
          const tKey = `${w.courseId}__${w.section}__T__${rowIdx}`;
          m[tKey] = w.empId;
        }
        if (Number(course.P || 0) > 0) {
          const pKey = `${w.courseId}__${w.section}__P__${rowIdx}`;
          m[pKey] = w.empId;
        }
      }
    });
    return m;
  }, [workloads, yearCourses]);

  const facultyStatusMap = useMemo(() => {
    const summary = {};
    facultyList.forEach((f) => {
      const capacity = Number(f.capacity);
      summary[f.empId] = {
        capacity: capacity,
        assignedHours: 0,
        remaining: capacity};
    });

    yearCourses.forEach((course) => {
      sections.forEach((sec) => {
        ['L', 'T', 'P'].forEach((type) => {
          const hours = Number(course[type] || 0);
          if (hours <= 0) return;

          const rowCount = typeRowCount(course, type);
          const assignedEmpIds = Array.from(
            new Set(
              Array.from({ length: rowCount }, (_, i) => allocMap[`${course.courseId || course.id}__${sec}__${type}__${i}`]).filter(Boolean)
            )
          );

          if (assignedEmpIds.length === 0) return;

          const split = hours / assignedEmpIds.length;
          assignedEmpIds.forEach((empId) => {
            if (!summary[empId]) {
              const fac = facultyList.find(f => String(f.empId) === String(empId));
              const capacity = fac ? Number(fac.capacity) : 0;
              summary[empId] = { capacity: capacity, assignedHours: 0, remaining: capacity };
            }
            summary[empId].assignedHours += split;
          });
        });
      });
    });

    Object.keys(summary).forEach((empId) => {
      summary[empId].assignedHours = Number(summary[empId].assignedHours.toFixed(2));
      summary[empId].remaining = Number((summary[empId].capacity - summary[empId].assignedHours).toFixed(2));
    });

    return summary;
  }, [allocMap, yearCourses, sections, facultyList]);

  // -- Fetch from server ----------------------------------------------------
  // M-4 FIX: Pass year filter to avoid fetching all allocations for all years
  const fetchAllocations = useCallback(async ({ withLoader = true } = {}) => {
    if (withLoader) setLoading(true);
    try {
      const data = await fetchAllPages('/deva/allocations', { year: yearKey, semester: selectedSemester, academicYear: selectedAcademicYear }, { headers: authHeader() });
      if (!data.success) {
        return { success: false, message: data.message || 'Could not load allocations.' };
      }
      
      const allocArray = Array.isArray(data.data) ? data.data : [];
      setAllocations(allocArray);
      return { success: true };
    } catch (error) {
      return { success: false, message: error.message || 'Could not load allocations.' };
    } finally {
      if (withLoader) setLoading(false);
    }
  }, [yearKey, selectedSemester, selectedAcademicYear]);

  const refreshAllocationReadData = useCallback(async ({ withLoader = true } = {}) => {
    if (withLoader) setLoading(true);

    const [allocRes, workloadRes, mainFacultyRes] = await Promise.all([
      fetchAllocations({ withLoader: false }),
      fetchWorkloads(),
      fetchMainFaculty(),
    ]);

    const failed = [allocRes, workloadRes, mainFacultyRes].find((result) => !result?.success);
    if (failed) {
      showToast({ type: 'error', message: failed.message || 'Failed to refresh allocation data.' });
    } else {
      markSynced();
    }

    if (withLoader) setLoading(false);
  }, [fetchAllocations, fetchWorkloads, fetchMainFaculty, markSynced]);

  useEffect(() => {
    refreshAllocationReadData({ withLoader: true });
  }, [refreshAllocationReadData]);

  // M-5 FIX: Guard against concurrent polling — skip if previous request still in flight
  const isRefreshingRef = useRef(false);
  useEffect(() => {
    const id = setInterval(async () => {
      if (isRefreshingRef.current) return; // skip if already running
      isRefreshingRef.current = true;
      try {
        await refreshAllocationReadData({ withLoader: false });
      } finally {
        isRefreshingRef.current = false;
      }
    }, 30000); // Increased to 30s (was 15s) to reduce server load
    return () => clearInterval(id);
  }, [refreshAllocationReadData]);

  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) refreshAllocationReadData({ withLoader: false });
    };
    const onRealtimeReload = () => {
      refreshAllocationReadData({ withLoader: false });
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);
    window.addEventListener('wlm:allocations_reload', onRealtimeReload);
    window.addEventListener('wlm:workloads_reload', onRealtimeReload);
    window.addEventListener('wlm:sections_reload', onRealtimeReload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
      window.removeEventListener('wlm:allocations_reload', onRealtimeReload);
      window.removeEventListener('wlm:workloads_reload', onRealtimeReload);
      window.removeEventListener('wlm:sections_reload', onRealtimeReload);
    };
  }, [refreshAllocationReadData]);

  // Real-time WebSocket listener for workload and allocation updates
  useEffect(() => {
    const handleWsMessage = (data) => {
      if (data && (data.type === 'workload_updated' || data.type === 'allocation_updated' || data.type === 'CAPACITY_UPDATE')) {

        refreshAllocationReadData({ withLoader: false });
      }
    };
    wsClient.on('message', handleWsMessage);
    return () => {
      wsClient.off('message', handleWsMessage);
    };
  }, [refreshAllocationReadData]);

  // -- Build allocMap from server data --------------------------------------
  // Workload Page is the SOURCE OF TRUTH
  useEffect(() => {
    const map = {};
    const allocationsByYear = allocations.filter(a => a.year === yearKey);
    
    // 1. Populate from persisted allocations
    allocationsByYear.forEach(a => {
      const lSlots =
        a.lectureSlots && a.lectureSlots.length > 0
          ? a.lectureSlots
          : a.lectureSlot?.empId ? [a.lectureSlot] : [];
      
      lSlots.forEach((sl, i) => {
        if (sl?.empId) {
          map[`${a.courseId}__${a.section}__L__${i}`] = sl.empId;
        }
      });
      
      (a.tutorialSlots || []).forEach((sl, i) => {
        if (sl?.empId) {
          map[`${a.courseId}__${a.section}__T__${i}`] = sl.empId;
        }
      });
      
      (a.practicalSlots || []).forEach((sl, i) => {
        if (sl?.empId) {
          map[`${a.courseId}__${a.section}__P__${i}`] = sl.empId;
        }
      });
    });
    
    // 2. OVERLAY WORKLOAD PAGE ASSIGNMENTS DIRECTLY (Source of Truth)
    workloads.forEach(w => {
      if (matchesActiveYear(w.year, w.program) && w.empId && w.allocationStatus !== 'CANCELLED') {
        const key = `${w.courseId}__${w.section}`;
        const course = yearCourses.find(c => String(c.id || c.courseId) === String(w.courseId));
        
        if (w.facultyRole === 'Main Faculty') {
          // L-R1 always receives Main Faculty
          map[`${key}__L__0`] = w.empId;
          // T-R1 receives Main Faculty if course has tutorial hours
          if (course ? Number(course.T || 0) > 0 : true) {
            map[`${key}__T__0`] = w.empId;
          }
          // P-R1 receives Main Faculty if course has practical hours
          if (course ? Number(course.P || 0) > 0 : true) {
            map[`${key}__P__0`] = w.empId;
          }
        } else if (w.facultyRole === 'TA' && w.allocationRow != null) {
          const rowIdx = Number(w.allocationRow);
          if (rowIdx >= 1 && rowIdx <= 3) {
            if (course ? Number(course.T || 0) > 0 : true) {
              map[`${key}__T__${rowIdx}`] = w.empId;
            }
            if (course ? Number(course.P || 0) > 0 : true) {
              map[`${key}__P__${rowIdx}`] = w.empId;
            }
          }
        }
      }
    });

    // 3. OVERLAY mainFacultyMap for any additional main faculty entries
    Object.entries(mainFacultyMap).forEach(([key, val]) => {
      if (val?.empId) {
        const [courseIdStr] = key.split('__');
        const course = yearCourses.find(c => String(c.id || c.courseId) === String(courseIdStr));
        map[`${key}__L__0`] = val.empId;
        if (course ? Number(course.T || 0) > 0 : true) {
          map[`${key}__T__0`] = val.empId;
        }
        if (course ? Number(course.P || 0) > 0 : true) {
          map[`${key}__P__0`] = val.empId;
        }
      }
    });
    
    // 4. OVERLAY TA workload row assignments (source of truth for R2-R4 TA slots)
    Object.entries(taWorkloadMap).forEach(([key, empId]) => {
      if (empId) {
        map[key] = empId;
      }
    });
    
    setAllocMap(prev => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(map);
      if (prevKeys.length === nextKeys.length && prevKeys.every(k => prev[k] === map[k])) {
        return prev;
      }
      return map;
    });
    setUnsaved(false);
  }, [allocations, yearKey, mainFacultyMap, taWorkloadMap, yearCourses, workloads]);

  // -- Reset sections when year/program changes ------------------------------
  useEffect(() => {
    const candidateKeys = [
      yearKey,
      `${activeProgram}_${activeYear}`,
      activeYear
    ];
    let found = [];
    if (activeProgram === 'M.Tech') {
      const mTechKey = `M.Tech_${activeYear}`;
      found = Array.isArray(sectionsConfig[mTechKey]) && sectionsConfig[mTechKey].length > 0
        ? sectionsConfig[mTechKey]
        : ['1'];
    } else {
      for (const k of candidateKeys) {
        if (Array.isArray(sectionsConfig[k]) && sectionsConfig[k].length > 0) {
          found = sectionsConfig[k];
          break;
        }
      }
    }
    setSections(prev => {
      if (prev.length === found.length && prev.every((v, i) => v === found[i])) {
        return prev;
      }
      return [...found];
    });
  }, [yearKey, sectionsConfig, activeProgram, activeYear]);

  useEffect(() => () => {
    Object.values(persistTimersRef.current).forEach((id) => clearTimeout(id));
    persistTimersRef.current = {};
  }, []);

  // -- isAutoFilled: R1 matches main faculty workload assignment; or TA workload-driven --
  const isAutoFilled = useCallback((courseId, section, type, rowIdx) => {
    const mainKey = `${courseId}__${section}`;
    const workloadEmpId = mainFacultyMap[mainKey]?.empId || workloads.find(w =>
      w.facultyRole === 'Main Faculty' &&
      String(w.courseId) === String(courseId) &&
      String(w.section) === String(section) &&
      w.allocationStatus !== 'CANCELLED'
    )?.empId;

    if (rowIdx === 0) {
      const currentEmpId = allocMap[`${courseId}__${section}__${type}__0`];
      return !!workloadEmpId && currentEmpId === workloadEmpId;
    }
    // R2-R4: check if this slot is auto-driven by a TA workload
    if ((type === 'T' || type === 'P') && rowIdx >= 1) {
      const allocKey = `${courseId}__${section}__${type}__${rowIdx}`;
      const currentEmpId = allocMap[allocKey];
      if (taWorkloadMap[allocKey] && currentEmpId === taWorkloadMap[allocKey]) return true;
      // T/P mirror badge
      const mirrorType = type === 'T' ? 'P' : 'T';
      const mirrorEmpId = allocMap[`${courseId}__${section}__${mirrorType}__${rowIdx}`];
      return !!(currentEmpId && currentEmpId === mirrorEmpId);
    }
    return false;
  }, [allocMap, mainFacultyMap, taWorkloadMap, workloads]);

  // -- Build faculty slot object, prefer details from assigned workloads --
  const toSlot = useCallback((empId, courseId, section, slotType = 'L', rowIdx = 0) => {
    if (!empId) return { empId: '', empName: '', designation: '', hours: 0 };

    const course = yearCourses.find(c => String(c.id || c.courseId) === String(courseId));
    const wl = workloads.find(w =>
      String(w.empId) === String(empId) &&
      String(w.courseId) === String(courseId) &&
      matchesActiveYear(w.year, w.program) &&
      String(w.section) === String(section) &&
      w.allocationStatus !== 'CANCELLED'
    );

    const resolveSlotHours = () => {
      if (wl) {
        if (slotType === 'L') return wl.facultyRole === 'TA' ? 0 : Number(wl.manualL ?? course?.L ?? 0);
        if (slotType === 'T') return Number(wl.manualT ?? course?.T ?? 0);
        if (slotType === 'P') return Number(wl.manualP ?? course?.P ?? 0);
      }
      if (course) {
        if (slotType === 'L') return rowIdx === 0 ? Number(course.L || 0) : 0;
        if (slotType === 'T') return Number(course.T || 0);
        if (slotType === 'P') return Number(course.P || 0);
      }
      return 0;
    };

    const slotHours = resolveSlotHours();

    if (wl) {
      return {
        empId: wl.empId,
        empName: wl.empName || empId,
        designation: wl.designation || '',
        hours: slotHours
      };
    }

    const f = facultyList.find(ff => String(ff.empId) === String(empId));
    return f
      ? { empId: f.empId, empName: f.name || f.empId, designation: f.designation || '', hours: slotHours }
      : { empId, empName: empId, designation: '', hours: slotHours };
  }, [workloads, yearCourses, facultyList, matchesActiveYear]);

  const persistAllocationForCombo = useCallback(async (courseId, section, sourceMap) => {
    const course = yearCourses.find(c => String(c.id || c.courseId) === String(courseId));
    if (!course) return { success: false, message: 'Course not found for allocation save.' };

    const collectSlots = (type) =>
      Array.from({ length: typeRowCount(course, type) }, (_, i) =>
        toSlot(sourceMap[`${courseId}__${section}__${type}__${i}`] || '', courseId, section, type, i)
      );

    const lectureSlots = collectSlots('L');
    const tutorialSlots = collectSlots('T');
    const practicalSlots = collectSlots('P');

    try {
      const res = await fetch(`${API}/deva/allocations`, {
        method: 'POST',
        headers: authHeader(),
        body: JSON.stringify({
          courseId,
          subjectCode: course.subjectCode,
          subjectName: course.subjectName,
          shortName: course.shortName,
          program: course.program,
          year: yearKey,
          section,
          fixedL: course.L,
          fixedT: course.T,
          fixedP: course.P,
          C: course.C,
          lectureSlots,
          lectureSlot: lectureSlots[0] || { empId: '', empName: '', designation: '', hours: 0 },
          tutorialSlots,
          practicalSlots,
          academicYear: selectedAcademicYear,
          semester: selectedSemester,
        })});
      const data = await res.json();
      if (!res.ok || !data?.success) {
        return { success: false, message: data?.message || 'Could not persist allocation.' };
      }

      // ✅ REAL-TIME UPDATE: Refetch the allocation to ensure UI reflects latest server data
      const refetchResult = await refetchAllocationData(courseId, yearKey, section);
      if (!refetchResult.success) {
        console.warn('⚠️  Allocation saved but refetch failed. UI may show stale data.');
      } else {

      }

      return { success: true };
    } catch (e) {
      console.error('Error persisting allocation:', e);
      return { success: false, message: e.message || 'Could not persist allocation.' };
    }
  }, [yearCourses, yearKey, toSlot, refetchAllocationData, selectedAcademicYear, selectedSemester]);

  const queueAutoPersist = useCallback((courseId, section, sourceMap) => {
    const key = `${courseId}__${section}`;
    if (persistTimersRef.current[key]) {
      clearTimeout(persistTimersRef.current[key]);
    }

    persistTimersRef.current[key] = setTimeout(async () => {
      const result = await persistAllocationForCombo(courseId, section, sourceMap);
      if (!result.success) {
        showToast({ type: 'error', message: result.message || 'Could not auto-save allocation.' });
        setUnsaved(true);
        return;
      }
      setUnsaved(false);
      markSynced();
    }, 350);
  }, [persistAllocationForCombo, markSynced]);

  // -- Main setter — auto-fill logic lives here ------------------------------
  const setFacultyAlloc = useCallback((courseId, section, type, rowIdx, empId) => {
    const mainKey = `${courseId}__${section}`;
    const isMainAssigned = !!mainFacultyMap[mainKey]?.empId || workloads.some(w =>
      w.facultyRole === 'Main Faculty' &&
      String(w.courseId) === String(courseId) &&
      String(w.section) === String(section) &&
      w.allocationStatus !== 'CANCELLED'
    );
    if (rowIdx === 0 && isMainAssigned) {
      showToast.warning('Main faculty slot (R1) is locked to the Workload Page assignment.');
      return;
    }
    // Prevent self-conflict between R1 (Main Faculty) and R2-R4 on the exact same course+section
    if (rowIdx >= 1 && empId && mainFacultyMap[mainKey]?.empId && String(mainFacultyMap[mainKey].empId) === String(empId)) {
      showToast.warning('This faculty member is already assigned in R1 (Main Faculty) for this course & section.');
      return;
    }
    // Prevent manual override for TA workload-driven slots (R2-R4)
    if (rowIdx >= 1 && (type === 'T' || type === 'P')) {
      const taKey = `${courseId}__${section}__${type}__${rowIdx}`;
      if (taWorkloadMap[taKey]) {
        showToast.warning('This TA slot is auto-assigned from the Workload Page. Update the workload assignment to modify it.');
        return;
      }
    }
    let nextSnapshot = null;
    setAllocMap(prev => {
      const next = { ...prev };
      const rowKey = `${courseId}__${section}__${type}__${rowIdx}`;

      next[rowKey] = empId;

      // AUTO-FILL RULE 1: When L.R1 is set, automatically populate T.R1 and P.R1
      if (type === 'L' && rowIdx === 0) {
        const course = courseList.find(c => String(c.id || c.courseId) === String(courseId));
        if (Number(course?.T || 0) > 0) {
          next[`${courseId}__${section}__T__0`] = empId;
        }
        if (Number(course?.P || 0) > 0) {
          next[`${courseId}__${section}__P__0`] = empId;
        }
      }

      // MIRROR RULE 2: When T.R2-R4 or P.R2-R4 is set, mirror to the opposite type
      if ((type === 'T' || type === 'P') && rowIdx >= 1) {
        const mirrorType = type === 'T' ? 'P' : 'T';
        const mirrorKey = `${courseId}__${section}__${mirrorType}__${rowIdx}`;
        const course = courseList.find(c => String(c.id || c.courseId) === String(courseId));
        if ((mirrorType === 'T' ? Number(course?.T || 0) : Number(course?.P || 0)) > 0 && !taWorkloadMap[mirrorKey]) {
          if (!next[mirrorKey] || next[mirrorKey] === empId || empId === '') {
            next[mirrorKey] = empId;
          }
        }
      }
      nextSnapshot = next;
      return next;
    });
    setUnsaved(true);
    if (nextSnapshot) {
      queueAutoPersist(courseId, section, nextSnapshot);
    }
  }, [mainFacultyMap, taWorkloadMap, courseList, queueAutoPersist, workloads]);

  // -- Save all (batched via /bulk-save) ------------------------------------
  const saveAll = async () => {
    setSaving(true);
    const items = [];
    yearCourses.forEach(course => {
      const cid = Number(course.courseId || course.id);
      sections.forEach(sec => {
        const hasData = ['L', 'T', 'P'].some(type =>
          Array.from({ length: typeRowCount(course, type) }, (_, i) =>
            allocMap[`${cid}__${sec}__${type}__${i}`]
          ).some(Boolean)
        );
        if (!hasData) return;

        const collectSlots = (type) =>
          Array.from({ length: typeRowCount(course, type) }, (_, i) =>
            toSlot(allocMap[`${cid}__${sec}__${type}__${i}`] || '', cid, sec, type, i)
          );

        const lectureSlots = collectSlots('L');
        items.push({
          courseId: cid,
          subjectCode: course.subjectCode,
          subjectName: course.subjectName,
          shortName: course.shortName,
          program: course.program,
          year: yearKey,
          section: sec,
          fixedL: course.L,
          fixedT: course.T,
          fixedP: course.P,
          C: course.C,
          lectureSlots,
          lectureSlot: lectureSlots[0] || { empId: '', empName: '', designation: '', hours: 0 },
          tutorialSlots: collectSlots('T'),
          practicalSlots: collectSlots('P'),
        });
      });
    });

    if (items.length === 0) {
      setSaving(false);
      showToast.info('No allocated cells to save.');
      return;
    }

    const errors = [];
    const BATCH_SIZE = 50;
    const saveBatchId = `alloc_bulk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const chunk = items.slice(i, i + BATCH_SIZE);
      try {
        const res = await fetch(`${API}/deva/allocations/bulk-save`, {
          method: 'POST',
          headers: {
            ...authHeader(),
            'Idempotency-Key': `${saveBatchId}_${i}`,
          },
          body: JSON.stringify({
            academicYear: selectedAcademicYear,
            semester: selectedSemester,
            items: chunk,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          errors.push(data?.message || 'Batch save error');
        } else if (Array.isArray(data?.data?.errors) && data.data.errors.length > 0) {
          errors.push(...data.data.errors);
        }
      } catch (e) {
        errors.push(e.message);
      }
    }

    setSaving(false);
    if (errors.length) {
      showToast.warning(`Saved with ${errors.length} error(s). Please review skipped slots.`);
    } else {
      showToast.success('All allocations saved successfully.');
      setUnsaved(false);
      await refreshAllocationReadData({ withLoader: false });
    }
  };



  const allocationExportRows = useMemo(() => {
    const rows = [];
    let skippedCount = 0;
    
    yearCourses.forEach((course) => {
      sections.forEach((section) => {
        ['L', 'T', 'P'].forEach((type) => {
          const rowsCount = typeRowCount(course, type);
          for (let i = 0; i < rowsCount; i += 1) {
            const key = `${course.courseId || course.id}__${section}__${type}__${i}`;
            const empId = allocMap[key] || '';
            if (!empId) {
              skippedCount += 1;
              continue;
            }
            const fac = facultyList.find(f => f.empId === empId);
            rows.push({
              program: course.program,
              year: yearKey,
              section,
              subjectCode: course.subjectCode,
              subjectName: course.subjectName,
              shortName: course.shortName,
              type,
              slot: i + 1,
              fixedHours: course[type] || 0,
              empId,
              facultyName: fac?.name || empId,
              designation: fac?.designation || ''});
          }
        });
      });
    });
    
    // Validation logging
    console.log('ℹ️ Allocation Export Rows Generation:', {
      totalRowsGenerated: rows.length,
      skippedEmptySlots: skippedCount,
      byType: {
        lecture: rows.filter(r => r.type === 'L').length,
        tutorial: rows.filter(r => r.type === 'T').length,
        practical: rows.filter(r => r.type === 'P').length},
      sampleRows: rows.slice(0, 5)});
    
    return rows;
  }, [yearCourses, sections, allocMap, yearKey, facultyList]);

  const allocationExportColumns = [
    { header: 'Program', key: 'program' },
    { header: 'Year', key: 'year' },
    { header: 'Section', key: 'section' },
    { header: 'Subject Code', key: 'subjectCode' },
    { header: 'Subject Name', key: 'subjectName' },
    { header: 'Short Name', key: 'shortName' },
    { header: 'Type', key: 'type' },
    { header: 'Row', key: 'slot' },
    { header: 'Fixed Hours', key: 'fixedHours' },
    { header: 'Emp ID', key: 'empId' },
    { header: 'Faculty Name', key: 'facultyName' },
    { header: 'Designation', key: 'designation' },
  ];

  const exportAllocations = async (format) => {
    if (!allocationExportRows.length) {
      showToast.info('No allocation rows to export for current filters.');
      return;
    }
    const baseName = `allocations_${activeProgram}_${yearKey}`;
    const payload = {
      fileName: baseName,
      title: `Allocation Export (${activeProgram} ${yearKey})`,
      columns: allocationExportColumns,
      rows: allocationExportRows,
      sheetName: 'Allocations'};
    try {
      if (format === 'csv') await exportAsCSV(payload);
      else if (format === 'excel') await exportAsExcel(payload);
      else await exportAsPDF(payload);
    } catch (err) {
      showToast.error(err?.message || 'Export failed.');
    }
  };

  const colCount = 3 + sections.length;

  if (loading) return <div className="ap-loading">Loading allocations...</div>;

  return (
    <div className="ap-wrapper">

      {/* -- Top bar -- */}
      <div className="ap-topbar">
        <div className="ap-topbar-left">
          <h2 className="ap-heading">Faculty Workload Allocation</h2>
          {unsaved && <span className="ap-unsaved-badge">⚠️ Unsaved changes</span>}
          <span className="ap-sync-meta">Last synced: {formatSyncedAt(lastSyncedAt)}</span>
        </div>
        <div className="ap-topbar-right">
          {isAdmin && (
            <>
              <button
                className="ap-btn ap-btn-export"
                onClick={() => refreshAllocationReadData({ withLoader: false })}
              >↻ Retry Sync</button>
              <button
                className="ap-btn ap-btn-save"
                onClick={saveAll}
                disabled={saving || !unsaved}
              >
                {saving ? 'Saving...' : '💾 Save All'}
              </button>
              <button
                className="ap-btn ap-btn-export"
                onClick={() => exportAllocations('csv')}
                disabled={allocationExportRows.length === 0}
              >📥 CSV</button>
              <button
                className="ap-btn ap-btn-export"
                onClick={() => exportAllocations('excel')}
                disabled={allocationExportRows.length === 0}
              >📊 Excel</button>
              <button
                className="ap-btn ap-btn-export"
                onClick={() => exportAllocations('pdf')}
                disabled={allocationExportRows.length === 0}
              >📄 PDF</button>
              <button
                className="ap-btn ap-btn-export"
                onClick={() => setShowMainFacultyExportModal(true)}
                title="Course-wise Main Faculty Workload Export"
                style={{
                  background: '#0284c7',
                  borderColor: '#0284c7',
                  color: '#ffffff',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >📋 Main Faculty Export</button>
            </>
          )}
        </div>
      </div>


      {/* -- Program tabs -- */}
      <div className="ap-prog-tabs">
        {PROGRAMS.map(p => (
          <button
            key={p}
            className={`ap-prog-tab${activeProgram === p ? ' active' : ''}`}
            onClick={() => { setActiveProgram(p); setActiveYear('I'); }}
          >
            {p}
          </button>
        ))}
      </div>

      {/* -- Year tabs -- */}
      <div className="ap-year-tabs">
        {displayYears.map(y => (
          <button
            key={y}
            className={`ap-year-tab${activeYear === y ? ' active' : ''}`}
            onClick={() => setActiveYear(y)}
          >
            {y} Year
          </button>
        ))}
      </div>


      {/* -- Legend -- */}
      <div className="ap-legend">
        <span className="ap-leg-item"><span className="ap-leg-dot ap-leg-dot-L" />L — Lecture</span>
        <span className="ap-leg-item"><span className="ap-leg-dot ap-leg-dot-T" />T — Tutorial</span>
        <span className="ap-leg-item"><span className="ap-leg-dot ap-leg-dot-P" />P — Practical</span>
        <span className="ap-leg-item"><span className="ap-leg-dot ap-leg-dot-auto" />⚡ Auto-filled (L R1 → T/P R1 &amp; T↔P same row)</span>
        <span className="ap-leg-item"><span className="ap-leg-star">★</span> Main Faculty (L Row 1)</span>
      </div>

      {isAdmin && (
        <div className="ap-autofill-notice">
          ℹ️ <strong>R1</strong> (Main Faculty) is locked to workload assignment. Selecting faculty in <strong>L R1</strong> auto-fills
          <strong> T R1</strong> and <strong>P R1</strong> instantly.
          &nbsp;|&nbsp; <strong>R2, R3, R4</strong> are reserved for <strong>Supporting Faculty</strong> and <strong>TA</strong> only.
          &nbsp;|&nbsp; Assigning a TA in <strong>T R2/R3/R4</strong> automatically mirrors to the same <strong>P row</strong> (and vice-versa).
        </div>
      )}

      {/* -- Allocation Grid -- */}
      <div className="ap-grid-wrap">
        {yearCourses.length === 0 ? (
          <div className="ap-empty">
            No courses found for {activeYear} Year.
          </div>
        ) : (
          <table className="ap-table">
            <thead>
              <tr className="ap-thead-row">
                <th className="ap-th ap-th-course">Course</th>
                <th className="ap-th ap-th-type">Type</th>
                <th className="ap-th ap-th-row">Row</th>
                {sections.map((s, i) => (
                  <th key={`${s}-${i}`} className="ap-th ap-th-sec">
                    Section {i + 1}
                    <span className="ap-sec-letter"> ({s})</span>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {yearCourses.map((course, ci) => {
                const types     = ['L', 'T', 'P'].filter(t => typeRowCount(course, t) > 0);
                const totalRows = types.reduce((sum, t) => sum + typeRowCount(course, t), 0);
                const rows      = [];
                let courseFirst = true;

                types.forEach((type) => {
                  const rowCount = typeRowCount(course, type);
                  for (let rowIdx = 0; rowIdx < rowCount; rowIdx++) {
                    const isFirstOfType   = rowIdx === 0;
                    const isFirstOfCourse = courseFirst && isFirstOfType;
                    if (isFirstOfCourse) courseFirst = false;
                    const isMainL = type === 'L' && rowIdx === 0;

                    rows.push(
                      <tr
                        key={`${course.courseId || course.id}-${type}-${rowIdx}`}
                        className={[
                          'ap-tr',
                          `ap-tr-${type.toLowerCase()}`,
                          isFirstOfType   ? 'ap-tr-type-first'   : '',
                          isFirstOfCourse ? 'ap-tr-course-first' : '',
                          rowIdx === rowCount - 1 ? 'ap-tr-type-last' : '',
                        ].filter(Boolean).join(' ')}
                      >
                        {/* Course cell — one per course, rowSpan = all type rows */}
                        {isFirstOfCourse && (
                          <td rowSpan={totalRows} className="ap-td-course">
                            <div className="ap-course-code">{course.subjectCode}</div>
                            <div className="ap-course-name">{course.subjectName}</div>
                            <div className="ap-course-meta">
                              <span className="ap-prog-badge" style={{ background: '#e0e7ff', color: '#3730a3', padding: '2px 6px', borderRadius: '4px', fontSize: '11px', marginRight: '4px', border: '1px solid #c7d2fe' }}>{course.program || (PROGRAMS[0] || 'B.Tech')}</span>
                              <span className="ap-credit-badge">C:{course.C}</span>
                              {course.L > 0 && <span className="ap-hrs-badge ap-hrs-L">L{course.L}</span>}
                              {course.T > 0 && <span className="ap-hrs-badge ap-hrs-T">T{course.T}</span>}
                              {course.P > 0 && <span className="ap-hrs-badge ap-hrs-P">P{course.P}</span>}
                            </div>
                          </td>
                        )}

                        {/* Type badge — one per type group, rowSpan = sub-rows of that type */}
                        {isFirstOfType && (
                          <td rowSpan={rowCount} className={`ap-td-type ap-td-type-${type.toLowerCase()}`}>
                            <span className={`ap-type-badge ap-type-${type.toLowerCase()}`}>{type}</span>
                            <div className="ap-type-label">{TYPE_LABEL[type]}</div>
                          </td>
                        )}

                        {/* Row number + main-faculty badge */}
                        <td className={`ap-td-rownum ap-rownum-${type.toLowerCase()}`}>
                          <span className="ap-rownum">R{rowIdx + 1}</span>
                          {isMainL && <span className="ap-main-badge">★ Main</span>}
                        </td>

                        {/* Faculty cells — one per section */}
                        {sections.map((section, si) => {
                          const courseIdVal = course.courseId || course.id;
                          const empId = allocMap[`${courseIdVal}__${section}__${type}__${rowIdx}`] || '';
                          const auto  = isAutoFilled(courseIdVal, section, type, rowIdx);
                          
                          const effectiveFacultyList = facultyList;

                          return (
                            <td
                              key={`${section}-${si}`}
                              className={`ap-td-cell${auto ? ' ap-td-auto' : ''}`}
                            >
                              <CellPicker
                                courseId={courseIdVal}
                                section={section}
                                type={type}
                                rowIdx={rowIdx}
                                empId={empId}
                                isAuto={auto}
                                isAdmin={isAdmin}
                                facultyStatusMap={facultyStatusMap}
                                facultyList={effectiveFacultyList}
                                mainFacultyMap={mainFacultyMap}
                                taWorkloadMap={taWorkloadMap}
                                workloads={workloads}
                                yearKey={yearKey}
                                onSelect={(eid) => setFacultyAlloc(courseIdVal, section, type, rowIdx, eid)}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  }
                });

                // Spacer row between courses
                if (ci < yearCourses.length - 1) {
                  rows.push(
                    <tr key={`spacer-${course.courseId || course.id}`} className="ap-tr-spacer">
                      <td colSpan={colCount} />
                    </tr>
                  );
                }
                return rows;
              })}
            </tbody>
          </table>
        )}
      </div>

      {saving && <div className="ap-saving-indicator">Saving...</div>}
      {workloadsLoading && <div className="ap-saving-indicator">Syncing workloads...</div>}

      {/* ── Course-wise Main Faculty Export Modal ── */}
      {showMainFacultyExportModal && (
        <Suspense fallback={null}>
          <CourseMainFacultyExportModal
            isOpen={showMainFacultyExportModal}
            onClose={() => setShowMainFacultyExportModal(false)}
            initialAcademicYear={selectedAcademicYear}
            initialSemester={selectedSemester}
            initialProgram={activeProgram || 'All'}
          />
        </Suspense>
      )}
    </div>
  );
};

export default AllocationPage;

