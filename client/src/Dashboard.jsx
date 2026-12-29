import React, { useState, useEffect, useMemo, useCallback, lazy, Suspense } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAcademicPeriod } from './AcademicPeriodContext';
import GlobalPeriodSelector from './components/GlobalPeriodSelector';
import MobileBottomNav from './components/MobileBottomNav';
import LoadingIndicator from './LoadingIndicator';
import API from './config';
import { fetchAllPages, fetchJsonWithRetry } from './utils/apiFetchAll';
import { fetchSectionsConfig } from './utils/sectionsApi';
import { logAuthDiagnostics } from './utils/authDiagnostics';
import { useSharedData } from './DataContext';
import wsClient from './utils/WebSocketClient';
import { useMobileExperience } from './utils/mobileApp';
import MobileAppTopBar from './components/MobileAppTopBar';
import { InkoraAdminOverview, InkoraFacultyOverview } from './components/InkoraOverview';
import './Dashboard.css';

const FacultyPage = lazy(() => import('./FacultyPage'));
const CoursesPage = lazy(() => import('./CoursesPage'));
const SectionManagementPage = lazy(() => import('./SectionManagementPage'));
const WorkloadPage = lazy(() => import('./WorkloadPage'));
const AllocationPage = lazy(() => import('./AllocationPage'));
const FacultyFormPage = lazy(() => import('./FacultyFormPage'));
const MySubmissionsPage = lazy(() => import('./MySubmissionsPage'));
const MyWorkloadPage = lazy(() => import('./MyWorkloadPage'));
const ProfilePage = lazy(() => import('./ProfilePage'));
const AcademicYearManagementPage = lazy(() => import('./AcademicYearManagementPage'));
const AdminManagement = lazy(() => import('./components/AdminManagement'));
const DesignationManagementModal = lazy(() => import('./components/DesignationManagementModal'));
const OverloadedFacultyModal = lazy(() => import('./OverloadedFacultyModal'));

const DESIGNATION_COLOR_PALETTE = [
  { color: '#4f46e5', bg: '#eef2ff' }, // Indigo
  { color: '#0891b2', bg: '#ecfeff' }, // Cyan
  { color: '#2563eb', bg: '#eff6ff' }, // Blue
  { color: '#7c3aed', bg: '#f5f3ff' }, // Violet
  { color: '#059669', bg: '#ecfdf5' }, // Emerald
  { color: '#d97706', bg: '#fffbeb' }, // Amber
  { color: '#e11d48', bg: '#ffe4e6' }, // Rose
  { color: '#0d9488', bg: '#f0fdfa' }, // Teal
  { color: '#9333ea', bg: '#faf5ff' }, // Purple
];

const KNOWN_DESIGNATION_COLORS = {
  'teaching associate': { color: '#4f46e5', bg: '#eef2ff' },
  'teaching assistant': { color: '#0891b2', bg: '#ecfeff' },
  'teaching assistant-i': { color: '#2563eb', bg: '#eff6ff' },
  'teaching assistant-ii': { color: '#7c3aed', bg: '#f5f3ff' },
  'teaching instructor': { color: '#059669', bg: '#ecfdf5' },
};

const getDesignationColor = (name = '', index = 0) => {
  const clean = String(name || '').trim().toLowerCase();
  if (KNOWN_DESIGNATION_COLORS[clean]) {
    return KNOWN_DESIGNATION_COLORS[clean];
  }
  return DESIGNATION_COLOR_PALETTE[Math.abs(index) % DESIGNATION_COLOR_PALETTE.length];
};

const isTaDesignation = (name = '') => {
  const n = String(name || '').toLowerCase();
  return n.includes('teaching associate') || n.includes('teaching assistant') || n.includes('teaching instructor') || n.startsWith('ta');
};

const NAV_ITEMS = [
  {
    key: 'academic-years',
    label: 'Academic Years',
    colorClass: 'nav-color-indigo',
    adminOnly: true,
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line>
      </svg>
    ),
  },
  {
    key: 'dashboard',
    label: 'Dashboard',
    colorClass: 'nav-color-green',
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="7" />
        <rect x="14" y="3" width="7" height="7" />
        <rect x="14" y="14" width="7" height="7" />
        <rect x="3" y="14" width="7" height="7" />
      </svg>
    ),
  },
  {
    key: 'faculty',
    label: 'Faculty',
    colorClass: 'nav-color-blue',
    adminOnly: true,
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    key: 'courses',
    label: 'Courses',
    colorClass: 'nav-color-yellow',
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      </svg>
    ),
  },
  {
    key: 'sections',
    label: 'Sections',
    colorClass: 'nav-color-indigo',
    adminOnly: true,
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="8" cy="5" r="3" />
        <path d="M11 7H21M11 12H21M11 17H21" />
        <circle cx="8" cy="12" r="3" />
        <circle cx="8" cy="19" r="3" />
      </svg>
    ),
  },
  {
    key: 'workload',
    label: 'Work Load',
    colorClass: 'nav-color-orange',
    adminOnly: true,
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
        <line x1="8" y1="21" x2="16" y2="21" />
        <line x1="12" y1="17" x2="12" y2="21" />
      </svg>
    ),
  },
  {
    key: 'allocation',
    label: 'Allocation',
    colorClass: 'nav-color-teal',
    adminOnly: true,
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" />
        <rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" />
      </svg>
    ),
  },

  {
    key: 'facultyform',
    label: 'Faculty Form',
    colorClass: 'nav-color-cyan',
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="16" y1="13" x2="8" y2="13" />
        <line x1="16" y1="17" x2="8" y2="17" />
        <polyline points="10 9 9 9 8 9" />
      </svg>
    ),
  },
  {
    key: 'designations',
    label: 'Designations',
    colorClass: 'nav-color-indigo',
    adminOnly: true,
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
        <line x1="7" y1="7" x2="7.01" y2="7"></line>
      </svg>
    ),
  },
  {
    key: 'admin-management',
    label: 'Admin Mgmt',
    colorClass: 'nav-color-red',
    adminOnly: true,
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
  },
  {
    key: 'myworkload',
    label: 'My Workload',
    colorClass: 'nav-color-orange',
    facultyOnly: true,
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
        <line x1="8" y1="21" x2="16" y2="21" />
        <line x1="12" y1="17" x2="12" y2="21" />
      </svg>
    ),
  },
  {
    key: 'mysubmissions',
    label: 'My Submission',
    colorClass: 'nav-color-purple',
    facultyOnly: true,
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="9 11 12 14 22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    ),
  },

];

const toPct = (value) => Math.max(0, Math.min(100, value));

const AUTO_REFRESH_MS = 60000;

const Dashboard = ({ user = {}, onLogout, initialTab }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useMobileExperience();
  const publicUrl = process.env.PUBLIC_URL || '';
  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const urlTab = searchParams.get('tab');

  const resolvedInitialTab = initialTab || urlTab || 'dashboard';
  const [activeNav, setActiveNav] = useState(resolvedInitialTab);
  const [sidebarOpen, setSidebarOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));
  const [dashMode, setDashModeState] = useState(() => {
    try {
      const saved = sessionStorage.getItem('wlm_dash_mode');
      if (saved === 'admin' || saved === 'faculty') return saved;
      if (user?.role === 'admin' || user?.role === 'Admin') return 'admin';
    } catch {
      // ignore storage access error
    }
    return null;
  });

  const setDashMode = useCallback((mode) => {
    try {
      if (mode) {
        sessionStorage.setItem('wlm_dash_mode', mode);
      } else {
        sessionStorage.removeItem('wlm_dash_mode');
      }
    } catch {
      // ignore
    }
    setDashModeState(mode);
  }, []);

  const [expandedCard, setExpandedCard] = useState(null);

  useEffect(() => {
    const tabFromUrl = searchParams.get('tab');
    const effective = initialTab || tabFromUrl || 'dashboard';
    setActiveNav(prev => (prev !== effective ? effective : prev));
  }, [initialTab, searchParams]);

  const handleNavClick = (tabKey) => {
    setActiveNav(tabKey);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
    navigate(initialTab ? `/${tabKey}` : `/?tab=${tabKey}`, { replace: false });
  };

  // Close mobile/tablet drawer on Escape key
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && typeof window !== 'undefined' && window.innerWidth < 1024 && sidebarOpen) {
        setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  // Helper to format session time
  const formatSessionTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // ── Shared state across pages ──────────────────
  const [formEnabled, setFormEnabled] = useState(true);
  const [editEnabled, setEditEnabled] = useState(true);
  const [submissions, setSubmissions] = useState([]);

  const handleNewSubmission = sub => setSubmissions(prev => [...prev, sub]);
  const handleDelSubmission = id => setSubmissions(prev => prev.filter(s => s.id !== id));
  const handleUpdateSubmission = sub => setSubmissions(prev => prev.map(s => s.id === sub.id ? sub : s));




  const isAdmin = dashMode ? (dashMode === 'admin') : (user?.role === 'admin' || user?.role === 'Admin' || user?.canAccessAdmin === true);

  const token = () => {
    const t = localStorage.getItem('wlm_token');
    if (!t) {
      console.error('[Dashboard] No token in localStorage - user may not be authenticated');
      logAuthDiagnostics();
    }
    return t || '';
  };
  const authHeaders = useCallback(() => {
    const t = token();
    const headers = { Authorization: `Bearer ${t}` };
    if (!t) {
      console.warn('[Dashboard] Creating Authorization header with empty token');
    }
    return headers;
  }, []);

  const {
    setFaculty, setCourses, setAllocations, setSectionsConfig: setSharedSectionsConfig, setSystemConfig,
    setAcademicYears
  } = useSharedData();

  const { selectedSemester, selectedAcademicYear, selectedAcademicYearId, academicYears, changeAcademicPeriod } = useAcademicPeriod();

  const [dashboardData, setDashboardData] = useState({
    loading: false,
    error: '',
    faculty: [],
    allocations: [],
    courses: [],
  });
  const [analytics, setAnalytics] = useState({
    loading: false,
    overloaded: [],
    pending: [],
    perfect: [],
    designationStats: [],
    taDesignationStats: [],
  });
  const [desigTab, setDesigTab] = useState('ALL');
  const [dashboardCards, setDashboardCards] = useState({
    loading: false,
    courses: { total: 0, assigned: 0, notAssigned: 0, due: 0 },
    sectionsByYear: [],
    hours: { L: { total: 0, assigned: 0, pending: 0 }, T: { total: 0, assigned: 0, pending: 0 }, P: { total: 0, assigned: 0, pending: 0 } }
  });
  const [dashboardLastSyncedAt, setDashboardLastSyncedAt] = useState(null);
  const [submissionsLastSyncedAt, setSubmissionsLastSyncedAt] = useState(null);
  const [dashboardSyncError, setDashboardSyncError] = useState('');
  const [submissionsSyncError, setSubmissionsSyncError] = useState('');
  const [sectionsConfig, setSectionsConfig] = useState(null);
  const [sectionYear, setSectionYear] = useState('I');
  const [masterData, setMasterData] = useState({ faculty: [], courses: [] });
  const [showOverloadedModal, setShowOverloadedModal] = useState(false);
  const [myAssignedCourseCount, setMyAssignedCourseCount] = useState(0);

  // Listen to WebSocket for real-time workload updates
  useEffect(() => {
    const handleWsMessage = (data) => {
      if (data && data.type === 'workload_updated') {
        console.log('[Dashboard] Detected workload_updated via socket, refreshing dashboard...');
        refreshDashboardData();
      }
    };
    wsClient.on('message', handleWsMessage);
    return () => {
      wsClient.off('message', handleWsMessage);
    };
  }, [authHeaders]);

  const formatSyncedAt = useCallback((date) => {
    if (!date) return 'Not synced yet';
    return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }, []);

  const refreshSubmissions = useCallback(async () => {
    if (!user?.id) return;
    const headers = { Authorization: `Bearer ${token()}` };

    // Validate token before making requests
    if (!headers.Authorization.replace('Bearer ', '').trim()) {
      console.error('[refreshSubmissions] No valid token available');
      setSubmissionsSyncError('Authentication failed. Please log in again.');
      return;
    }

    if (isAdmin) {
      try {
        const data = await fetchAllPages('/deva/submissions', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers });
        if (!data.success) {
          setSubmissionsSyncError(data.message || 'Failed to refresh submissions.');
          return;
        }
        setSubmissions(Array.isArray(data.data) ? data.data : []);
        setSubmissionsSyncError('');
        setSubmissionsLastSyncedAt(new Date());
      } catch {
        setSubmissionsSyncError('Failed to refresh submissions.');
      }
      return;
    }

    try {
      const facultyEmpId = user?.id || user?.empId;
      if (!facultyEmpId) return;
      const yearIdParam = selectedAcademicYearId ? `&academicYearId=${selectedAcademicYearId}` : '';
      const result = await fetchJsonWithRetry(`${API}/deva/submissions/by-faculty/${facultyEmpId}?semester=${selectedSemester}&academicYear=${selectedAcademicYear}${yearIdParam}`, {
        headers,
        silentMode: true // Suppress logs for expected 404 (no submission yet)
      });
      const data = result.data || {};

      // 404 is expected if the faculty hasn't submitted yet - just ignore it
      if (result.status === 404) {
        setSubmissions([]);
        setSubmissionsSyncError('');
        setSubmissionsLastSyncedAt(new Date());
        return;
      }

      if (result.success && data.success) {
        const submissionObj = data.data;
        // Only add to list if it's a real submitted record (id is not null)
        // The server returns {id: null, prefs: [], ...} as a template when no submission exists
        if (submissionObj && submissionObj.id !== null && submissionObj.id !== undefined) {
          setSubmissions([submissionObj]);
        } else {
          setSubmissions([]); // No real submission yet
        }
        setSubmissionsSyncError('');
        setSubmissionsLastSyncedAt(new Date());
      } else {
        // Don't show error for 'no submission' state — it's expected for new faculty
        if (result.status !== 404) {
          setSubmissionsSyncError(result.message || data.message || 'Failed to refresh submissions.');
        } else {
          setSubmissions([]);
          setSubmissionsSyncError('');
          setSubmissionsLastSyncedAt(new Date());
        }
      }
    } catch {
      setSubmissionsSyncError('Failed to refresh submissions.');
    }
  }, [user, isAdmin, selectedSemester, selectedAcademicYear, selectedAcademicYearId]);

  // Fetch submissions + toggle settings from the server
  useEffect(() => {
    if (!user?.id) return;
    const headers = { Authorization: `Bearer ${token()}` };

    const refreshSettings = async () => {
      const [formResult, editResult] = await Promise.all([
        fetchJsonWithRetry(`${API}/deva/settings/form-status?semester=${selectedSemester}&academicYear=${selectedAcademicYear}`, { headers }),
        fetchJsonWithRetry(`${API}/deva/settings/edit-status?semester=${selectedSemester}&academicYear=${selectedAcademicYear}`, { headers }),
      ]);
      const formData = formResult.data?.data || formResult.data || {};
      const editData = editResult.data?.data || editResult.data || {};

      if (formResult.success && typeof formData.formEnabled === 'boolean') {
        setFormEnabled(formData.formEnabled);
      }
      if (editResult.success && typeof editData.editEnabled === 'boolean') {
        setEditEnabled(editData.editEnabled);
      }
    };

    const refreshAssignedCourses = async () => {
      if (isAdmin) return;
      const facultyEmpId = user?.id || user?.empId;
      if (!facultyEmpId) return;
      const result = await fetchAllPages('/deva/workloads', { empId: facultyEmpId, semester: selectedSemester, academicYear: selectedAcademicYear }, { headers });
      if (result.success) {
        const uniqueSubjects = new Set();
        (result.data || []).forEach(w => uniqueSubjects.add(w.subjectCode));
        setMyAssignedCourseCount(uniqueSubjects.size);
      }
    };

    // For non-admin: Fetch submissions ONCE on mount (no repeated refresh)
    if (!isAdmin) {
      refreshSubmissions();
      refreshSettings();
      refreshAssignedCourses();
      return;
    }

    // For admin: Setup auto-refresh interval for submissions
    refreshSubmissions();
    refreshSettings();

    const id = setInterval(() => {
      refreshSubmissions();
    }, AUTO_REFRESH_MS);

    return () => clearInterval(id);
  }, [user, isAdmin, refreshSubmissions, selectedSemester, selectedAcademicYear]);

  const refreshDashboardData = useCallback(async () => {
    if (!isAdmin) return;

    // Validate token before making requests
    const headers = authHeaders();
    if (!headers.Authorization.replace('Bearer ', '').trim()) {
      console.error('[refreshDashboardData] No valid token available');
      setDashboardData(prev => ({
        ...prev,
        loading: false,
        error: 'Authentication failed. Please log in again.',
      }));
      return;
    }

    setDashboardData(prev => ({ ...prev, loading: true, error: '' }));
    try {
      const [fReq, aReq, cReq, configReq] = await Promise.allSettled([
        fetchAllPages('/deva/faculty', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers }),
        fetchAllPages('/deva/allocations', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers }),
        fetchAllPages('/deva/courses', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers }),
        fetchJsonWithRetry(`${API}/deva/config`, { headers })
      ]);

      const nextData = {};
      const errors = [];
      let successCount = 0;

      if (fReq.status === 'fulfilled' && fReq.value?.success) {
        nextData.faculty = Array.isArray(fReq.value.data) ? fReq.value.data : [];
        successCount += 1;
      } else {
        errors.push(
          (fReq.status === 'fulfilled' && fReq.value?.message) || 'Faculty data refresh failed.'
        );
      }

      if (aReq.status === 'fulfilled' && aReq.value?.success) {
        nextData.allocations = Array.isArray(aReq.value.data) ? aReq.value.data : [];
        successCount += 1;
      } else {
        errors.push(
          (aReq.status === 'fulfilled' && aReq.value?.message) || 'Allocations data refresh failed.'
        );
      }

      if (cReq.status === 'fulfilled' && cReq.value?.success) {
        nextData.courses = Array.isArray(cReq.value.data) ? cReq.value.data : [];
        successCount += 1;
      } else {
        errors.push(
          (cReq.status === 'fulfilled' && cReq.value?.message) || 'Courses data refresh failed.'
        );
      }

      if (configReq.status === 'fulfilled' && configReq.value?.success) {
        setSystemConfig(configReq.value.data || {});
      }

      setDashboardData(prev => ({
        ...prev,
        ...nextData,
        loading: false,
        error: successCount === 0 ? 'Could not load live dashboard data.' : '',
      }));

      // Also update shared context
      if (nextData.faculty) setFaculty(nextData.faculty);
      if (nextData.allocations) setAllocations(nextData.allocations);
      if (nextData.courses) setCourses(nextData.courses);

      if (successCount > 0) {
        setDashboardLastSyncedAt(new Date());
      }

      if (successCount === 0) {
        setDashboardSyncError('Could not load live dashboard data.');
      } else if (errors.length > 0) {
        setDashboardSyncError('Some dashboard data could not be refreshed. Showing latest available data.');
      } else {
        setDashboardSyncError('');
      }
    } catch {
      setDashboardData(prev => ({
        ...prev,
        loading: false,
        error: prev.faculty.length || prev.allocations.length || prev.courses.length
          ? ''
          : 'Could not load live dashboard data.',
      }));
      setDashboardSyncError('Could not refresh dashboard data. Showing latest available data.');
    }
  }, [isAdmin, authHeaders, selectedSemester, selectedAcademicYear, setFaculty, setAllocations, setCourses, setSystemConfig]);

  useEffect(() => {
    if (!isAdmin) return;
    refreshDashboardData();
    const id = setInterval(refreshDashboardData, AUTO_REFRESH_MS);
    const onRealtimeReload = () => { refreshDashboardData(); };
    window.addEventListener('wlm:allocations_reload', onRealtimeReload);
    window.addEventListener('wlm:workloads_reload', onRealtimeReload);
    window.addEventListener('wlm:settings_reload', onRealtimeReload);
    window.addEventListener('wlm:academic_period_reload', onRealtimeReload);
    window.addEventListener('wlm:designations_reload', onRealtimeReload);
    return () => {
      clearInterval(id);
      window.removeEventListener('wlm:allocations_reload', onRealtimeReload);
      window.removeEventListener('wlm:workloads_reload', onRealtimeReload);
      window.removeEventListener('wlm:settings_reload', onRealtimeReload);
      window.removeEventListener('wlm:academic_period_reload', onRealtimeReload);
      window.removeEventListener('wlm:designations_reload', onRealtimeReload);
    };
  }, [isAdmin, refreshDashboardData]);

  useEffect(() => {
    if (!isAdmin) return;
    let isMounted = true;
    const fetchAnalytics = async () => {
      setAnalytics(prev => ({ ...prev, loading: true }));
      try {
        const headers = authHeaders();
        const res = await fetch(`${API}/deva/stats/dashboard-analytics?semester=${selectedSemester}&academicYear=${selectedAcademicYear}`, { headers });
        if (!res.ok) throw new Error('Analytics fetch failed');
        const json = await res.json();
        if (isMounted && json.success) {
          const stats = json.data.designationStats || json.data.taDesignationStats || [];
          setAnalytics({
            loading: false,
            overloaded: json.data.overloaded || [],
            pending: json.data.pending || [],
            perfect: json.data.perfect || [],
            designationStats: stats,
            taDesignationStats: stats,
          });
        }
      } catch (err) {
        if (isMounted) setAnalytics(prev => ({ ...prev, loading: false }));
      }
    };
    fetchAnalytics();
    return () => { isMounted = false; };
  }, [isAdmin, authHeaders, dashboardLastSyncedAt, selectedSemester, selectedAcademicYear]);

  const refreshMasterData = useCallback(async () => {
    if (!user?.id) return;

    // Validate token before making requests
    const headers = authHeaders();
    if (!headers.Authorization.replace('Bearer ', '').trim()) {
      console.error('[refreshMasterData] No valid token available');
      setDashboardSyncError('Authentication failed. Please log in again.');
      return;
    }

    try {
      const [fReq, cReq, configReq] = await Promise.allSettled([
        fetchAllPages('/deva/faculty', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers }),
        fetchAllPages('/deva/courses', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers }),
        fetchJsonWithRetry(`${API}/deva/config`, { headers })
      ]);

      const facultyOk = fReq.status === 'fulfilled' && fReq.value?.success;
      const coursesOk = cReq.status === 'fulfilled' && cReq.value?.success;
      const configOk = configReq.status === 'fulfilled' && configReq.value?.success;
      const hasAnySuccess = facultyOk || coursesOk || configOk;

      setMasterData(prev => ({
        faculty: facultyOk ? (Array.isArray(fReq.value.data) ? fReq.value.data : []) : prev.faculty,
        courses: coursesOk ? (Array.isArray(cReq.value.data) ? cReq.value.data : []) : prev.courses,
      }));

      // Also update shared context
      if (facultyOk) setFaculty(Array.isArray(fReq.value.data) ? fReq.value.data : []);
      if (coursesOk) setCourses(Array.isArray(cReq.value.data) ? cReq.value.data : []);
      if (configOk) setSystemConfig(configReq.value.data || {});

      if (hasAnySuccess) {
        setDashboardLastSyncedAt(new Date());
        if (facultyOk && coursesOk) {
          setDashboardSyncError('');
        } else {
          setDashboardSyncError('Some dashboard data could not be refreshed. Showing latest available data.');
        }
      } else {
        setDashboardSyncError('Could not refresh dashboard data. Showing latest available data.');
      }
    } catch {
      setDashboardSyncError('Could not refresh dashboard data. Showing latest available data.');
    }
  }, [user?.id, authHeaders, selectedSemester, selectedAcademicYear, setFaculty, setCourses, setSystemConfig]);

  useEffect(() => {
    refreshMasterData();
    const id = setInterval(refreshMasterData, AUTO_REFRESH_MS);
    return () => clearInterval(id);
  }, [refreshMasterData]);

  const fetchSections = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const sections = await fetchSectionsConfig(selectedAcademicYear, selectedSemester);
      setSectionsConfig(sections || null);
      setSharedSectionsConfig(sections || null);
    } catch {
      setSectionsConfig(null);
      setSharedSectionsConfig(null);
    }
  }, [isAdmin, setSharedSectionsConfig, selectedAcademicYear, selectedSemester]);

  useEffect(() => {
    if (!isAdmin || activeNav !== 'dashboard') return;
    fetchSections();
  }, [isAdmin, activeNav, fetchSections]);

  const [integrityData, setIntegrityData] = useState(null);
  const [integrityLoading, setIntegrityLoading] = useState(false);
  const [integrityError, setIntegrityError] = useState('');

  const fetchIntegrity = useCallback(async () => {
    if (!isAdmin) return;

    // Validate token before making requests
    const headers = authHeaders();
    if (!headers.Authorization.replace('Bearer ', '').trim()) {
      console.error('[fetchIntegrity] No valid token available');
      setIntegrityError('Authentication failed. Please log in again.');
      return;
    }

    setIntegrityLoading(true);
    setIntegrityError('');
    try {
      const res = await fetch(`${API}/deva/stats/integrity`, {
        method: 'GET',
        headers
      });
      const data = await res.json();
      if (data.success) {
        setIntegrityData(data.data);
      } else {
        setIntegrityError(data.message || 'Failed to load integrity report.');
      }
    } catch {
      setIntegrityError('Failed to load integrity report.');
    } finally {
      setIntegrityLoading(false);
    }
  }, [isAdmin, authHeaders]);

  useEffect(() => {
    if (isAdmin && activeNav === 'dashboard') fetchIntegrity();
  }, [isAdmin, activeNav, fetchIntegrity]);

  const [sectionModal, setSectionModal] = useState(null); // null | { mode: 'add'|'rename'|'delete', section?: string, input: string }

  const openAddSection = () => setSectionModal({ mode: 'add', input: '' });
  const openRenameSection = (section) => setSectionModal({ mode: 'rename', section, input: section });
  const openDeleteSection = (section) => setSectionModal({ mode: 'delete', section, input: '' });
  const closeSectionModal = () => setSectionModal(null);

  const confirmSectionModal = async () => {
    if (!sectionModal) return;
    const { mode, section, input } = sectionModal;
    closeSectionModal();

    const qs = new URLSearchParams();
    if (selectedAcademicYear) qs.append('academicYear', selectedAcademicYear);
    if (selectedSemester) qs.append('semester', selectedSemester);
    const qsString = qs.toString() ? `?${qs.toString()}` : '';

    if (mode === 'add') {
      if (!input.trim()) return;
      const res = await fetch(`${API}/deva/settings/sections/${encodeURIComponent(sectionYear)}${qsString}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ section: input.trim(), academicYear: selectedAcademicYear, semester: selectedSemester }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        console.warn('Section add failed:', data?.message);
        return;
      }
      setSectionsConfig(data?.data || null);
      setSharedSectionsConfig(data?.data || null);
    } else if (mode === 'rename') {
      if (!input.trim() || input.trim() === section) return;
      const res = await fetch(`${API}/deva/settings/sections/${encodeURIComponent(sectionYear)}/${encodeURIComponent(section)}${qsString}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ newSection: input.trim(), academicYear: selectedAcademicYear, semester: selectedSemester }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        console.warn('Section rename failed:', data?.message);
        return;
      }
      setSectionsConfig(data?.data || null);
      setSharedSectionsConfig(data?.data || null);
    } else if (mode === 'delete') {
      const res = await fetch(`${API}/deva/settings/sections/${encodeURIComponent(sectionYear)}/${encodeURIComponent(section)}${qsString}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (data.success) {
        setSectionsConfig(data.data || null);
        setSharedSectionsConfig(data.data || null);
      }
    }
  };
  // ───────────────────────────────────────────────
  const visibleNav = NAV_ITEMS.filter(item => {
    if (item.adminOnly) return isAdmin;
    if (item.facultyOnly) return !isAdmin;
    return true;
  });

  const mySubmission = (submissions || []).find(s =>
    s.empId === (user?.id || user?.empId) &&
    (!selectedSemester || !s.semester || s.semester === selectedSemester) &&
    (!selectedAcademicYear || !s.academicYear || s.academicYear === selectedAcademicYear)
  );

  const MOBILE_SHORT_LABELS = {
    'dashboard': 'Home',
    'academic-years': 'Years',
    'faculty': 'Faculty',
    'courses': 'Courses',
    'sections': 'Sections',
    'workload': 'Workload',
    'allocation': 'Allocate',
    'facultyform': 'Form',
    'designations': 'Roles',
    'admin-management': 'Admins',
    'myworkload': 'My Load',
    'mysubmissions': 'Submitted',
  };

  const orderedDockNav = [
    ...visibleNav.filter(item => item.key === 'dashboard'),
    ...visibleNav.filter(item => item.key !== 'dashboard'),
  ];

  const mobileDockItems = [
    ...orderedDockNav.map(item => ({
      key: item.key,
      label: item.label,
      mobileLabel: MOBILE_SHORT_LABELS[item.key] || item.label,
      fullLabel: item.label,
      icon: item.icon,
      hasDot: item.key === 'mysubmissions' && !!mySubmission,
    })),
    ...(isAdmin ? [
      {
        key: 'course-wise-workload',
        label: 'Course Plan',
        mobileLabel: 'Plan',
        fullLabel: 'Course Wise Workload Details',
        path: '/course-wise-workload',
        icon: (
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" />
          </svg>
        ),
      },
      {
        key: 'course-loads',
        label: 'Course Loads',
        mobileLabel: 'Loads',
        fullLabel: 'Course Loads',
        path: '/course-loads',
        icon: (
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="3" y1="9" x2="21" y2="9" /><line x1="9" y1="21" x2="9" y2="9" />
          </svg>
        ),
      },
    ] : []),
    {
      key: 'profile',
      label: 'Profile',
      mobileLabel: 'Profile',
      fullLabel: 'Profile',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
        </svg>
      ),
      isProfile: true,
    },
  ];

  const mobilePrimaryKeys = isAdmin
    ? ['dashboard', 'faculty', 'courses']
    : ['dashboard', 'facultyform', 'myworkload'];

  const mobileQuickActions = isAdmin ? [
    {
      key: 'qa-workload',
      label: 'Assign Workload',
      subtitle: 'Allocate hours & TA/Main slots',
      icon: NAV_ITEMS.find(i => i.key === 'workload')?.icon,
      onClick: () => handleNavClick('workload'),
    },
    {
      key: 'qa-faculty',
      label: 'Manage Faculty',
      subtitle: 'Add, search & import faculty members',
      icon: NAV_ITEMS.find(i => i.key === 'faculty')?.icon,
      onClick: () => handleNavClick('faculty'),
    },
    {
      key: 'qa-courses',
      label: 'Manage Courses',
      subtitle: 'View & edit curriculum subjects',
      icon: NAV_ITEMS.find(i => i.key === 'courses')?.icon,
      onClick: () => handleNavClick('courses'),
    },
    {
      key: 'qa-allocation',
      label: 'Allocation Matrix',
      subtitle: 'Section-wise L / T / P grid',
      icon: NAV_ITEMS.find(i => i.key === 'allocation')?.icon,
      onClick: () => handleNavClick('allocation'),
    },
    {
      key: 'qa-cww',
      label: 'Course Wise Plan',
      subtitle: 'Batches, sections & student strength',
      icon: NAV_ITEMS.find(i => i.key === 'courses')?.icon,
      onClick: () => navigate('/course-wise-workload'),
    },
  ] : [
    {
      key: 'qa-form',
      label: 'Course Preference Form',
      subtitle: formEnabled ? 'Form is open — submit choices' : 'View current preference form status',
      icon: NAV_ITEMS.find(i => i.key === 'facultyform')?.icon,
      onClick: () => handleNavClick('facultyform'),
    },
    {
      key: 'qa-myworkload',
      label: 'My Assigned Workload',
      subtitle: 'Check weekly L / T / P schedule',
      icon: NAV_ITEMS.find(i => i.key === 'myworkload')?.icon,
      onClick: () => handleNavClick('myworkload'),
    },
    {
      key: 'qa-mysub',
      label: 'My Submissions',
      subtitle: mySubmission ? 'Review or edit submitted preferences' : 'No preferences submitted yet',
      icon: NAV_ITEMS.find(i => i.key === 'mysubmissions')?.icon,
      onClick: () => handleNavClick('mysubmissions'),
    },
    {
      key: 'qa-courses',
      label: 'Browse Courses',
      subtitle: 'Explore department curriculum',
      icon: NAV_ITEMS.find(i => i.key === 'courses')?.icon,
      onClick: () => handleNavClick('courses'),
    },
  ];

  const liveFaculty = isAdmin ? dashboardData.faculty : masterData.faculty;
  const liveCourses = isAdmin ? dashboardData.courses : masterData.courses;

  const dashboardComputed = useMemo(() => {
    if (!isAdmin) {
      return {
        courseRows: [],
        facultySummary: [],
        availableFaculty: [],
        fullyLoadedFaculty: [],
        overloadedFaculty: [],
        pendingCourses: [],
        pendingTotalHours: 0,
        pendingFacultyNeeded: 0,
      };
    }

    const rawAllocations = dashboardData.allocations || [];
    const allocationDocs = rawAllocations.filter(a => {

      return true;
    });
    const facultyMap = new Map((liveFaculty || []).map(f => [f.empId, f]));

    const getSlots = (a, type) => {
      if (type === 'L') {
        if (Array.isArray(a.lectureSlots) && a.lectureSlots.length > 0) return a.lectureSlots;
        return a.lectureSlot?.empId ? [a.lectureSlot] : [];
      }
      return type === 'T' ? (a.tutorialSlots || []) : (a.practicalSlots || []);
    };

    const courseRows = allocationDocs.map((a) => {
      const fixedL = Number(a.fixedL || 0);
      const fixedT = Number(a.fixedT || 0);
      const fixedP = Number(a.fixedP || 0);
      const totalWeeklyHours = fixedL + fixedT + fixedP;

      const typeInfo = {
        L: { hours: fixedL, slots: getSlots(a, 'L') },
        T: { hours: fixedT, slots: getSlots(a, 'T') },
        P: { hours: fixedP, slots: getSlots(a, 'P') },
      };

      const assignedByType = { L: [], T: [], P: [] };
      const pendingByType = { L: 0, T: 0, P: 0 };

      ['L', 'T', 'P'].forEach((type) => {
        const { hours, slots } = typeInfo[type];
        if (hours <= 0) return;

        const uniqueAssigned = Array.from(
          new Map(
            slots
              .filter(s => s?.empId)
              .map(s => {
                const f = facultyMap.get(s.empId);
                return [s.empId, { empId: s.empId, name: s.empName || f?.name || s.empId }];
              })
          ).values()
        );

        assignedByType[type] = uniqueAssigned;

        if (uniqueAssigned.length === 0) {
          pendingByType[type] = hours;
        }
      });

      const requiredTypes = ['L', 'T', 'P'].filter(type => typeInfo[type].hours > 0).length;
      const assignedTypes = ['L', 'T', 'P'].filter(type => typeInfo[type].hours > 0 && assignedByType[type].length > 0).length;
      const completionPct = requiredTypes === 0 ? 100 : Math.round((assignedTypes / requiredTypes) * 100);
      const pendingTotal = pendingByType.L + pendingByType.T + pendingByType.P;

      const assignedFacultyNames = Array.from(
        new Set(['L', 'T', 'P'].flatMap(type => assignedByType[type].map(m => m.name)))
      );

      return {
        key: `${a.courseId}__${a.section}`,
        courseName: a.subjectName,
        section: a.section,
        year: a.year,
        L: fixedL,
        T: fixedT,
        P: fixedP,
        totalWeeklyHours,
        assignedByType,
        assignedFacultyNames,
        pendingByType,
        pendingTotal,
        completionPct,
        missingTypes: ['L', 'T', 'P'].filter(t => pendingByType[t] > 0),
      };
    });

    const pendingCourses = courseRows.filter(c => c.pendingTotal > 0);

    return {
      courseRows,
      availableFaculty: analytics.pending,
      fullyLoadedFaculty: analytics.perfect,
      overloadedFaculty: analytics.overloaded,
      pendingCourses,
      pendingTotalHours: pendingCourses.reduce((s, c) => s + c.pendingTotal, 0),
      pendingFacultyNeeded: pendingCourses.reduce((s, c) => s + c.missingTypes.length, 0),
    };
  }, [isAdmin, dashboardData.allocations, liveFaculty, analytics]);

  // Compute faculty-specific stats
  const getMyStats = useMemo(() => {
    // Capacity Calculations
    let totalCapacity = 0;
    let totalAllocated = 0;
    let overloadedCount = 0;
    let availableCount = 0;

    (liveFaculty || []).forEach(f => {
      totalCapacity += Number(f.capacity);
      totalAllocated += (f.allocated || 0);
      if (f.status === 'Overloaded') overloadedCount++;
      if (f.status === 'Available') availableCount++;
    });

    const remainingCapacity = totalCapacity - totalAllocated;
    const avgUtilization = totalCapacity > 0 ? ((totalAllocated / totalCapacity) * 100).toFixed(1) : 0;

    if (isAdmin) {
      const summaryStats = [
        {
          label: 'Total Weekly Capacity',
          value: totalCapacity,
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
            </svg>
          ),
          color: '#3b82f6', bg: '#eff6ff',
        },
        {
          label: 'Total Allocated Hours',
          value: totalAllocated,
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
            </svg>
          ),
          color: '#8b5cf6', bg: '#f5f3ff',
        },
        {
          label: 'Remaining Capacity',
          value: remainingCapacity,
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
          ),
          color: '#22c55e', bg: '#f0fdf4',
        },
        {
          label: 'Average Utilization',
          value: `${avgUtilization}%`,
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21.21 15.89A10 10 0 1 1 8 2.83" /><path d="M22 12A10 10 0 0 0 12 2v10z" />
            </svg>
          ),
          color: '#eab308', bg: '#fefce8',
        },
      ];

      const totalFacultyCount = (dashboardComputed.overloadedFaculty?.length || 0) +
        (dashboardComputed.availableFaculty?.length || 0) +
        (dashboardComputed.fullyLoadedFaculty?.length || 0) || (liveFaculty ? liveFaculty.length : 0);

      const analyticsStats = [
        {
          label: 'Total Faculty',
          value: totalFacultyCount,
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          ),
          color: '#6b74e8', bg: '#eef0fd',
        },
        {
          label: 'Overloaded Faculty',
          value: dashboardComputed.overloadedFaculty ? dashboardComputed.overloadedFaculty.length : 0,
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          ),
          color: '#dc2626', bg: '#fee2e2',
        },
        {
          label: 'Pending Faculty',
          value: dashboardComputed.availableFaculty ? dashboardComputed.availableFaculty.length : 0,
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
            </svg>
          ),
          color: '#ca8a04', bg: '#fef9c3',
        },
        {
          label: 'Perfectly Assigned',
          value: dashboardComputed.fullyLoadedFaculty ? dashboardComputed.fullyLoadedFaculty.length : 0,
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" />
            </svg>
          ),
          color: '#16a34a', bg: '#dcfce7',
        },
        {
          label: 'Course Wise Workload Details',
          value: 'View',
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
            </svg>
          ),
          color: '#8b5cf6', bg: '#ede9fe',
          onClick: () => { navigate('/course-wise-workload'); },
        },
        {
          label: 'Course Loads',
          value: 'View',
          icon: (
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <line x1="3" y1="9" x2="21" y2="9" />
              <line x1="9" y1="21" x2="9" y2="9" />
            </svg>
          ),
          color: '#ec4899', bg: '#fce7f3',
          onClick: () => { navigate('/course-loads'); },
        },
      ];

      return {
        summaryStats,
        analyticsStats,
        capacityOverview: {
          totalCapacity,
          totalAllocated,
          remainingCapacity,
          avgUtilization,
          totalFacultyCount,
        },
      };
    }

    // Faculty stats - show faculty-specific metrics based on submissions and form status
    const summaryStats = [
      {
        label: 'My Courses',
        value: myAssignedCourseCount,
        icon: (
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
          </svg>
        ),
        color: '#22c55e', bg: '#dcfce7',
      },
      {
        label: 'Total Submissions',
        value: submissions.length,
        icon: (
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 11l3 3L22 4" />
            <path d="M20 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h11" />
          </svg>
        ),
        color: '#3b82f6', bg: '#dbeafe',
      },
    ];
    return { summaryStats, analyticsStats: [], capacityOverview: null };
  }, [isAdmin, mySubmission, submissions.length, dashboardComputed.overloadedFaculty?.length, dashboardComputed.availableFaculty?.length, dashboardComputed.fullyLoadedFaculty?.length, liveFaculty?.length, analytics, myAssignedCourseCount]);

  const { summaryStats, analyticsStats, capacityOverview } = getMyStats;

  const rawDesignations = useMemo(() => {
    return analytics.designationStats || analytics.taDesignationStats || [];
  }, [analytics.designationStats, analytics.taDesignationStats]);

  const taDesignationsCount = useMemo(() => {
    return rawDesignations.filter(d => isTaDesignation(d.designation || d.name)).length;
  }, [rawDesignations]);

  const facultyDesignationsCount = useMemo(() => {
    return rawDesignations.filter(d => !isTaDesignation(d.designation || d.name)).length;
  }, [rawDesignations]);

  const displayedDesignationStats = useMemo(() => {
    if (desigTab === 'TA') {
      return rawDesignations.filter(d => isTaDesignation(d.designation || d.name));
    }
    if (desigTab === 'FACULTY') {
      return rawDesignations.filter(d => !isTaDesignation(d.designation || d.name));
    }
    return rawDesignations;
  }, [rawDesignations, desigTab]);

  const totalDesignationFacultyCount = useMemo(() => {
    return (rawDesignations || []).reduce((sum, d) => sum + (Number(d.count) || 0), 0);
  }, [rawDesignations]);

  const displayedDesignationFacultyCount = useMemo(() => {
    return (displayedDesignationStats || []).reduce((sum, d) => sum + (Number(d.count) || 0), 0);
  }, [displayedDesignationStats]);

  // ─────────────────────────────────────────────────────────
  // Role picker — shown only for canAccessAdmin users before they choose
  // ─────────────────────────────────────────────────────────
  if (user?.canAccessAdmin && dashMode === null) {
    const initials = user?.name ? user.name.trim().split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase() : 'U';
    return (
      <div className="rp-overlay">
        {/* Animated background blobs */}
        <div className="rp-blob rp-blob-1" />
        <div className="rp-blob rp-blob-2" />
        <div className="rp-blob rp-blob-3" />

        <div className="rp-container">
          {/* Brand header */}
          <div className="rp-brand">
            <img src={`${publicUrl}/logo.webp`} alt="Logo" className="rp-brand-logo" />
            <div>
              <div className="rp-brand-name">Faculty Workload Management</div>
              <div className="rp-brand-sub">Vignan Foundation For Science Technology & Research - CSE Department</div>
            </div>
          </div>

          {/* User greeting */}
          <div className="rp-greeting">
            <div className="rp-avatar">{initials}</div>
            <h1 className="rp-welcome">Welcome back, <span className="rp-name-hl">{user?.name || 'User'}</span></h1>
            <p className="rp-sub">You have dual-access privileges. Select your dashboard to continue.</p>
          </div>

          {/* Role cards */}
          <div className="rp-cards">
            {/* Admin card */}
            <button className="rp-card rp-card-admin" onClick={() => setDashMode('admin')}>
              <div className="rp-card-glow" />
              <div className="rp-card-icon-wrap rp-icon-admin">
                <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                </svg>
              </div>
              <div className="rp-card-badge rp-badge-admin">ADMIN</div>
              <h3 className="rp-card-title">Admin Dashboard</h3>
              <p className="rp-card-desc">Manage faculty, courses, workloads, view all submissions and control form settings.</p>
              <ul className="rp-card-perks">
                <li><span className="rp-perk-dot rp-dot-admin" />Manage Faculty &amp; Courses</li>
                <li><span className="rp-perk-dot rp-dot-admin" />View All Submissions</li>
                <li><span className="rp-perk-dot rp-dot-admin" />Control Form &amp; Edit Access</li>
                <li><span className="rp-perk-dot rp-dot-admin" />Workload Assignment</li>
              </ul>
              <div className="rp-card-cta rp-cta-admin">Enter Admin Dashboard →</div>
            </button>

            {/* Faculty card */}
            <button className="rp-card rp-card-faculty" onClick={() => setDashMode('faculty')}>
              <div className="rp-card-glow" />
              <div className="rp-card-icon-wrap rp-icon-faculty">
                <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
                  <path d="M6 12v5c3 3 9 3 12 0v-5" />
                </svg>
              </div>
              <div className="rp-card-badge rp-badge-faculty">FACULTY</div>
              <h3 className="rp-card-title">Faculty Dashboard</h3>
              <p className="rp-card-desc">Submit your course preferences, view your submissions and track your workload.</p>
              <ul className="rp-card-perks">
                <li><span className="rp-perk-dot rp-dot-faculty" />Submit Course Preferences</li>
                <li><span className="rp-perk-dot rp-dot-faculty" />View My Submission</li>
                <li><span className="rp-perk-dot rp-dot-faculty" />Edit Preferences (if enabled)</li>
                <li><span className="rp-perk-dot rp-dot-faculty" />View Personal Profile</li>
              </ul>
              <div className="rp-card-cta rp-cta-faculty">Enter Faculty Dashboard →</div>
            </button>
          </div>

          {/* Footer */}
          <div className="rp-footer">
            <span className="rp-footer-id">ID: {user?.id || user?.empId || ''}</span>
            <button className="rp-logout-btn" onClick={onLogout}>
              <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
              Logout
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="dash-wrapper">

      {/* Top bar — Inkora clean frosted mobile bar on <=767px / native app; desktop topbar preserved */}
      {isMobile ? (
        <MobileAppTopBar
          title={activeNav === 'dashboard' ? (isAdmin ? 'Admin Overview' : 'CSE Faculty') : (NAV_ITEMS.find(n => n.key === activeNav)?.label || (activeNav === 'profile' ? 'My Profile' : 'CSE Work'))}
          user={user}
          isAdmin={isAdmin}
          canSwitchRole={Boolean(user?.canAccessAdmin)}
          onSwitchRole={() => { setDashMode(null); setActiveNav('dashboard'); }}
          onOpenProfile={() => handleNavClick('profile')}
          onLogout={onLogout}
          hasAttentionDot={Boolean(dashboardSyncError || submissionsSyncError || (isAdmin && dashboardComputed.overloadedFaculty?.length > 0))}
          onRefresh={() => {
            refreshSubmissions();
            if (isAdmin) {
              refreshDashboardData();
              fetchSections();
            } else {
              refreshMasterData();
            }
          }}
        />
      ) : (
      <header className="dash-topbar">
        <button
          type="button"
          className={`sidebar-toggle-btn${sidebarOpen ? ' is-open' : ''}`}
          onClick={() => setSidebarOpen(p => !p)}
          aria-expanded={sidebarOpen}
          aria-label={sidebarOpen ? 'Close menu' : 'Open menu'}
          title={sidebarOpen ? 'Close / collapse menu' : 'Open / expand menu'}
        >
          <svg className="sb-icon-menu" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="3" y1="6" x2="21" y2="6" />
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="3" y1="18" x2="21" y2="18" />
          </svg>
          <svg className="sb-icon-close" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>

        <div className="dash-topbar-brand">
          <img src={`${publicUrl}/logo.webp`} alt="Logo" className="dash-logo-mark" />
          <div className="dash-brand">
            <span className="dash-site-name">Faculty Work Load Management</span>
            <span className="dash-breadcrumb">
              {isAdmin
                ? <span className="dash-role-badge dash-role-admin">
                  Admin
                  {user?.canAccessAdmin && (
                    <span className="dash-dual-note" style={{ marginLeft: 6, fontWeight: 400, opacity: 0.75 }}>(dual-access)</span>
                  )}
                </span>
                : <span className="dash-role-badge dash-role-faculty">Faculty &middot; {user?.id || user?.empId || ''}</span>
              }
            </span>
          </div>
        </div>

        <div className="dash-topbar-right">

          <div className="dash-semester-toggle">
            <select
              aria-label="Academic Year"
              value={selectedAcademicYearId}
              onChange={(e) => changeAcademicPeriod(e.target.value, selectedSemester)}
              className="dash-period-select"
            >
              {academicYears.length > 0 ? academicYears.map(y => (
                <option key={y.id || y._id} value={y.id || y._id} style={{ color: '#000' }}>{y.name}</option>
              )) : <option value="" style={{ color: '#000' }}>Loading...</option>}
            </select>
          </div>

          <div className="dash-semester-toggle">
            {(academicYears.find(y => String(y.id || y._id) === String(selectedAcademicYearId))?.semesters || ['ODD', 'EVEN']).map(sem => {
              const semType = typeof sem === 'string' ? sem : sem.semesterType;
              return (
                <button
                  key={semType}
                  className={`dash-switch-btn ${selectedSemester === semType ? 'active' : ''}`}
                  style={{ background: selectedSemester === semType ? '#fff' : 'transparent', color: selectedSemester === semType ? '#0f172a' : '#fff', border: 'none', margin: 0 }}
                  onClick={() => changeAcademicPeriod(selectedAcademicYearId, semType)}
                >
                  {semType === 'ODD' ? 'Odd Sem' : 'Even Sem'}
                </button>
              );
            })}
          </div>

          {user?.canAccessAdmin && (
            <button
              className="dash-switch-btn"
              title="Switch between Admin and Faculty dashboard"
              onClick={() => { setDashMode(null); setActiveNav('dashboard'); }}
            >
              Switch Role
            </button>
          )}
          <button className="dash-logout-btn" onClick={onLogout}>
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
            Logout
          </button>
        </div>
      </header>
      )}

      <div className="dash-layout">
        {/* Sidebar */}
        <aside className={`dash-sidebar${sidebarOpen ? ' open' : ' collapsed'}`}>
          <div className="sidebar-drawer-header">
            <span className="sidebar-drawer-title">{isAdmin ? 'Admin Menu' : 'Faculty Menu'}</span>
            <button
              type="button"
              className="sidebar-close-btn"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close navigation menu"
              title="Close menu"
            >
              ✕
            </button>
          </div>
          <nav className="sidebar-nav">
            {visibleNav.map((item) => (
              <button
                key={item.key}
                className={`sidebar-nav-btn ${item.colorClass}${activeNav === item.key ? ' active' : ''}`}
                onClick={() => handleNavClick(item.key)}
                title={!sidebarOpen ? item.label : undefined}
              >
                <span className="sidebar-nav-icon">{item.icon}</span>
                <span className="sidebar-nav-label">{item.label}</span>
                {item.key === 'mysubmissions' && mySubmission && (
                  <span className="dash-nav-badge">1</span>
                )}
              </button>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <button
              className={`sidebar-nav-btn nav-color-rainbow${activeNav === 'profile' ? ' active' : ''}`}
              onClick={() => handleNavClick('profile')}
              title={!sidebarOpen ? 'Profile' : undefined}
            >
              <span className="sidebar-nav-icon">
                <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              </span>
              <span className="sidebar-nav-label">Profile</span>
            </button>
            <a
              href="https://my-profile-ruby-eta.vercel.app/"
              target="_blank"
              rel="noopener noreferrer"
              className="sidebar-dev-widget"
              title="Developed by Chanikya Chowdary Samineni"
            >
              <img
                src={`${publicUrl}/developer.webp`}
                alt="Chanikya Chowdary Samineni"
                className="sidebar-dev-avatar"
                width="30"
                height="30"
              />
              <span className="sidebar-dev-info">
                <span className="sidebar-dev-role">Built by</span>
                <span className="sidebar-dev-author">Chanikya Samineni</span>
              </span>
            </a>
          </div>
        </aside>

        {/* Mobile overlay — closes sidebar when tapping outside */}
        {sidebarOpen && <div className="sidebar-overlay open" onClick={() => setSidebarOpen(false)} />}

        {/* Page content */}
        <div className={`dash-page${sidebarOpen ? ' drawer-open' : ''}`}>
          <Suspense fallback={<LoadingIndicator message="Loading page..." />}>
          {activeNav === 'faculty' ? <FacultyPage isAdmin={isAdmin} /> :
            activeNav === 'courses' ? <CoursesPage isAdmin={isAdmin} /> :
              activeNav === 'sections' ? <SectionManagementPage /> :
                activeNav === 'workload' ? <WorkloadPage submissions={submissions} /> :
                  activeNav === 'allocation' ? <AllocationPage isAdmin={isAdmin} /> :
                    activeNav === 'myworkload' ? <MyWorkloadPage currentUser={user} /> :
                      activeNav === 'facultyform' ? (
                        <FacultyFormPage
                          formEnabled={formEnabled}
                          setFormEnabled={setFormEnabled}
                          editEnabled={editEnabled}
                          setEditEnabled={setEditEnabled}
                          submissions={submissions}
                          onSubmit={handleNewSubmission}
                          onUpdateSubmission={handleUpdateSubmission}
                          onDeleteSubmission={handleDelSubmission}
                          isAdmin={isAdmin}
                          currentUser={user}
                        />
                      ) :
                        activeNav === 'mysubmissions' ? (
                          <MySubmissionsPage
                            currentUser={user}
                            submissions={submissions}
                            formEnabled={formEnabled}
                            editEnabled={editEnabled}
                            onUpdateSubmission={handleUpdateSubmission}
                            onNavigateToForm={() => setActiveNav('facultyform')}
                          />
                        ) :
                          activeNav === 'profile' ? (
                            <ProfilePage user={user} submissions={submissions} onLogout={onLogout} dashMode={dashMode} />
                          ) : activeNav === 'admin-management' && isAdmin ? (
                            <AdminManagement user={user} />
                          ) : activeNav === 'designations' && isAdmin ? (
                            <div style={{ background: '#fff', color: '#1e293b', padding: 'clamp(14px, 2.5vw, 24px)', borderRadius: '8px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)', maxWidth: '800px', width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
                              <h2 style={{ marginTop: 0, marginBottom: '20px', color: '#1e293b' }}>Manage Designations</h2>
                              <DesignationManagementModal onClose={() => { }} isStandalone={true} />
                            </div>
                          ) : activeNav === 'academic-years' && isAdmin ? (
                            <AcademicYearManagementPage />
                          ) :

                            /* ── Dashboard overview ── */
                            <main className="dash-main">
                              {isMobile ? (
                                <>
                                  {(dashboardSyncError || submissionsSyncError) && (
                                    <div className="dash-live-warning dash-live-warning-row">
                                      <span>⚠️ {dashboardSyncError || submissionsSyncError}</span>
                                      <button
                                        className="dash-inline-retry"
                                        onClick={() => {
                                          refreshSubmissions();
                                          if (isAdmin) {
                                            refreshDashboardData();
                                            fetchSections();
                                          } else {
                                            refreshMasterData();
                                          }
                                        }}
                                      >
                                        Retry
                                      </button>
                                    </div>
                                  )}

                                  {isAdmin ? (
                                    <InkoraAdminOverview
                                      totalCapacity={capacityOverview?.totalCapacity ?? 0}
                                      totalAllocated={capacityOverview?.totalAllocated ?? 0}
                                      remainingCapacity={capacityOverview?.remainingCapacity ?? 0}
                                      avgUtilPct={capacityOverview?.avgUtilization ?? 0}
                                      totalFaculty={capacityOverview?.totalFacultyCount ?? 0}
                                      overloadedCount={dashboardComputed.overloadedFaculty?.length || 0}
                                      pendingCount={dashboardComputed.availableFaculty?.length || 0}
                                      perfectCount={dashboardComputed.fullyLoadedFaculty?.length || 0}
                                      expandedCard={
                                        expandedCard === 'Overloaded Faculty' ? 'overloaded'
                                        : expandedCard === 'Pending Faculty' ? 'pending'
                                        : expandedCard === 'Perfectly Assigned' ? 'perfect'
                                        : null
                                      }
                                      onToggleExpand={(cat) => {
                                        const map = {
                                          overloaded: 'Overloaded Faculty',
                                          pending: 'Pending Faculty',
                                          perfect: 'Perfectly Assigned',
                                        };
                                        const label = map[cat];
                                        setExpandedCard(expandedCard === label ? null : label);
                                      }}
                                      rawDesignations={rawDesignations}
                                      displayedDesignations={displayedDesignationStats}
                                      desigTab={desigTab}
                                      onChangeDesigTab={setDesigTab}
                                      taDesignationsCount={taDesignationsCount}
                                      facultyDesignationsCount={facultyDesignationsCount}
                                      onOpenDesignation={(desigId) => navigate(`/admin/designations/${desigId}`)}
                                      onOpenDesignationsPage={() => navigate('/admin/designations')}
                                      onNavigate={(path) => {
                                        if (path === '/faculty') {
                                          handleNavClick('faculty');
                                        } else {
                                          navigate(path);
                                        }
                                      }}
                                      onRetrySync={() => {
                                        refreshSubmissions();
                                        refreshDashboardData();
                                        fetchSections();
                                      }}
                                      syncText={`Synced ${formatSyncedAt(dashboardLastSyncedAt)}`}
                                      loading={analytics.loading || dashboardData.loading}
                                    />
                                  ) : (
                                    <InkoraFacultyOverview
                                      user={user}
                                      myAssignedCourseCount={myAssignedCourseCount}
                                      liveCoursesCount={liveCourses.length}
                                      submissionsCount={submissions.length}
                                      mySubmission={mySubmission}
                                      formEnabled={formEnabled}
                                      editEnabled={editEnabled}
                                      selectedAcademicYear={selectedAcademicYear}
                                      selectedSemester={selectedSemester}
                                      onNavigateTab={handleNavClick}
                                      onNavigatePath={(p) => navigate(p)}
                                      onRetrySync={() => {
                                        refreshSubmissions();
                                        refreshMasterData();
                                      }}
                                      syncText={`Synced ${formatSyncedAt(submissionsLastSyncedAt)}`}
                                    />
                                  )}
                                </>
                              ) : (
                              <>
                              <h1 className="dash-heading">
                                {isAdmin ? 'Admin Overview' : `Welcome, ${user?.name || 'Faculty'}`}
                              </h1>

                              <div className="dash-sync-row">
                                <span className="dash-sync-pill">Dashboard sync: {formatSyncedAt(dashboardLastSyncedAt)}</span>
                                <span className="dash-sync-pill">Submissions sync: {formatSyncedAt(submissionsLastSyncedAt)}</span>
                                <button
                                  className="dash-sync-retry"
                                  onClick={() => {
                                    refreshSubmissions();
                                    if (isAdmin) {
                                      refreshDashboardData();
                                      fetchSections();
                                    } else {
                                      refreshMasterData();
                                    }
                                  }}
                                >↻ Retry Sync</button>
                              </div>

                              {(dashboardSyncError || submissionsSyncError) && (
                                <div className="dash-live-warning dash-live-warning-row">
                                  <span>⚠️ {dashboardSyncError || submissionsSyncError}</span>
                                  <button
                                    className="dash-inline-retry"
                                    onClick={() => {
                                      refreshSubmissions();
                                      if (isAdmin) {
                                        refreshDashboardData();
                                        fetchSections();
                                      } else {
                                        refreshMasterData();
                                      }
                                    }}
                                  >
                                    Retry
                                  </button>
                                </div>
                              )}

                              {isAdmin && dashboardData.error && (
                                <div className="dash-live-warning">{dashboardData.error}</div>
                              )}

                              {isAdmin && dashboardData.loading && (
                                <div className="dash-live-note">Refreshing dashboard data...</div>
                              )}





                              {/* ── Summary Cards (New items below Header/Filters) ── */}
                              {isAdmin && (
                                <>
                                  <h2 style={{ fontSize: '1.25rem', fontWeight: 600, color: '#374151', marginBottom: '16px' }}>Summary</h2>
                                  <div className="dash-cards">
                                    {summaryStats.map((s) => (
                                      <div
                                        className="dash-card"
                                        key={s.label}
                                      >
                                        <div className="dash-card-icon" style={{ background: s.bg, color: s.color }}>
                                          {s.icon}
                                        </div>
                                        <div className="dash-card-info">
                                          <span className="dash-card-value" style={{ color: s.color }}>{s.value}</span>
                                          <span className="dash-card-label">{s.label}</span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </>
                              )}

                              {/* ── Analytics Section (Restored to previous layout) ── */}
                              {isAdmin && (
                                <>
                                  <h2 style={{ fontSize: '1.25rem', fontWeight: 600, color: '#374151', marginBottom: '16px', marginTop: '32px' }}>Analytics</h2>
                                  <div className="dash-cards">
                                    {analyticsStats.map((s) => (
                                      <div
                                        className="dash-card"
                                        key={s.label}
                                        style={{
                                          cursor: ['Overloaded Faculty', 'Pending Faculty', 'Perfectly Assigned'].includes(s.label) ? 'pointer' : 'default',
                                          border: expandedCard === s.label ? `2px solid ${s.color}` : '1px solid transparent',
                                        }}
                                        onClick={() => {
                                          if (s.onClick) {
                                            s.onClick();
                                            return;
                                          }
                                          if (['Overloaded Faculty', 'Pending Faculty', 'Perfectly Assigned'].includes(s.label)) {
                                            setExpandedCard(expandedCard === s.label ? null : s.label);
                                          }
                                        }}
                                        title={['Overloaded Faculty', 'Pending Faculty', 'Perfectly Assigned'].includes(s.label) ? `Click to view detailed list` : ''}
                                      >
                                        <div className="dash-card-icon" style={{ background: s.bg, color: s.color }}>
                                          {s.icon}
                                        </div>
                                        <div className="dash-card-info">
                                          <span className="dash-card-value" style={{ color: s.color }}>{s.value}</span>
                                          <span className="dash-card-label">{s.label}</span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>

                                  {/* ── Dynamic Designation-Wise Workload & Capacity Section ── */}
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', marginTop: '32px', flexWrap: 'wrap', gap: '12px' }}>
                                    <div>
                                      <h2 style={{ fontSize: '1.25rem', fontWeight: 600, color: '#374151', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <span>🏛️</span> Designation-Wise Workload &amp; Capacity
                                      </h2>
                                      <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                                        Database-driven analytics for all designations configured in Designation Management. Click any card to view detailed faculty workload allocations.
                                      </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                      {/* Small Box: All Designations Faculty Count */}
                                      <div style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '8px',
                                        background: '#eef2ff',
                                        border: '1px solid #c7d2fe',
                                        padding: '5px 12px',
                                        borderRadius: '10px',
                                        boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04)'
                                      }}>
                                        <span style={{ fontSize: '15px' }}>👥</span>
                                        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
                                          <span style={{ fontSize: '10px', color: '#6366f1', fontWeight: 700, letterSpacing: '0.5px', textTransform: 'uppercase' }}>
                                            Total Faculty
                                          </span>
                                          <span style={{ fontSize: '13.5px', fontWeight: 800, color: '#3730a3' }}>
                                            {totalDesignationFacultyCount} {desigTab !== 'ALL' && <span style={{ fontSize: '11px', fontWeight: 600, color: '#6366f1' }}>({displayedDesignationFacultyCount} in view)</span>}
                                          </span>
                                        </div>
                                      </div>

                                      {/* Academic Period Badge */}
                                      <span style={{
                                        fontSize: '12px',
                                        color: '#0369a1',
                                        background: '#e0f2fe',
                                        border: '1px solid #bae6fd',
                                        padding: '6px 12px',
                                        borderRadius: '10px',
                                        fontWeight: 600,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px'
                                      }}>
                                        <span>📅</span>
                                        <span>{selectedAcademicYear ? `${selectedAcademicYear} • ${selectedSemester || 'ODD'} Semester` : (selectedSemester ? `${selectedSemester} Semester` : 'Current Academic Period')}</span>
                                      </span>

                                      {desigTab === 'TA' && (
                                        <span style={{ fontSize: '12px', color: '#6b7280', background: '#f1f5f9', border: '1px solid #e2e8f0', padding: '6px 10px', borderRadius: '10px', fontWeight: 500 }}>
                                          Permitted for R2, R3, R4 Allocations Only
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Category Tabs */}
                                  <div className="dash-desig-tabs" style={{ display: 'flex', gap: '8px', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px', marginBottom: '18px', flexWrap: 'wrap' }}>
                                    <button
                                      type="button"
                                      onClick={() => setDesigTab('ALL')}
                                      style={{
                                        padding: '6px 14px',
                                        borderRadius: '20px',
                                        fontSize: '13px',
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        border: 'none',
                                        background: desigTab === 'ALL' ? '#4f46e5' : '#f1f5f9',
                                        color: desigTab === 'ALL' ? '#ffffff' : '#475569',
                                        transition: 'all 0.2s'
                                      }}
                                    >
                                      All Designations ({rawDesignations.length})
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDesigTab('TA')}
                                      style={{
                                        padding: '6px 14px',
                                        borderRadius: '20px',
                                        fontSize: '13px',
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        border: 'none',
                                        background: desigTab === 'TA' ? '#4f46e5' : '#f1f5f9',
                                        color: desigTab === 'TA' ? '#ffffff' : '#475569',
                                        transition: 'all 0.2s'
                                      }}
                                    >
                                      TA &amp; Instructors ({taDesignationsCount})
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDesigTab('FACULTY')}
                                      style={{
                                        padding: '6px 14px',
                                        borderRadius: '20px',
                                        fontSize: '13px',
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        border: 'none',
                                        background: desigTab === 'FACULTY' ? '#4f46e5' : '#f1f5f9',
                                        color: desigTab === 'FACULTY' ? '#ffffff' : '#475569',
                                        transition: 'all 0.2s'
                                      }}
                                    >
                                      Faculty Roles ({facultyDesignationsCount})
                                    </button>
                                  </div>

                                  <div className="dash-cards dash-desig-grid">
                                    {analytics.loading ? (
                                      [1, 2, 3, 4, 5].map(n => (
                                        <div key={n} className="dash-card" style={{ padding: '24px 20px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', minHeight: '140px', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center' }}>
                                          <div style={{ fontSize: '20px', marginBottom: '8px' }}>⏳</div>
                                          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>Loading analytics...</div>
                                        </div>
                                      ))
                                    ) : displayedDesignationStats.length === 0 ? (
                                      <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '30px', color: '#64748b', background: '#f8fafc', borderRadius: '10px' }}>
                                        <div style={{ fontSize: '24px', marginBottom: '8px' }}>📋</div>
                                        <div style={{ fontWeight: 600 }}>No designations found in this category.</div>
                                      </div>
                                    ) : (
                                      displayedDesignationStats.map((item, idx) => {
                                        const desigName = item.designation || item.name || '';
                                        const styling = getDesignationColor(desigName, idx);
                                        const desigId = item.id || item.designationId || item._id;
                                        const isOver = item.remainingCapacity < 0 || item.isOverloaded;
                                        const isTA = isTaDesignation(desigName);
                                        const allocHrs = Number(item.totalAllocated ?? 0);
                                        const capHrs = Number(item.totalCapacity ?? 0);
                                        const utilPct = capHrs > 0 ? Math.min(100, Math.max(0, Math.round((allocHrs / capHrs) * 100))) : 0;
                                        const nativeApp = isMobile;

                                        return (
                                          <div
                                            className={`dash-card dash-desig-card${isOver ? ' is-overloaded' : ''}`}
                                            key={desigId || desigName}
                                            style={{
                                              cursor: 'pointer',
                                              flexDirection: 'column',
                                              alignItems: 'stretch',
                                              padding: '18px 20px',
                                              border: isOver ? '1.5px solid #fca5a5' : '1px solid #e2e8f0',
                                              background: '#ffffff',
                                              transition: 'all 0.2s ease',
                                              borderRadius: '12px',
                                              boxShadow: '0 2px 4px rgba(0,0,0,0.04)'
                                            }}
                                            onClick={() => {
                                              if (desigId) {
                                                navigate(`/admin/designations/${desigId}`);
                                              }
                                            }}
                                            onMouseEnter={(e) => {
                                              e.currentTarget.style.transform = 'translateY(-2px)';
                                              e.currentTarget.style.boxShadow = '0 6px 12px rgba(0,0,0,0.08)';
                                              e.currentTarget.style.borderColor = styling.color;
                                            }}
                                            onMouseLeave={(e) => {
                                              e.currentTarget.style.transform = 'none';
                                              e.currentTarget.style.boxShadow = '0 2px 4px rgba(0,0,0,0.04)';
                                              e.currentTarget.style.borderColor = isOver ? '#fca5a5' : '#e2e8f0';
                                            }}
                                            title={`Click to view faculty details for ${desigName}`}
                                          >
                                            <div className="dash-desig-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'nowrap', gap: '8px', marginBottom: '10px' }}>
                                              <div className="dash-desig-title-row" style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                                                <div className="dash-card-icon" style={{ background: styling.bg, color: styling.color, width: '40px', height: '40px', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                                                    <circle cx="9" cy="7" r="4" />
                                                    <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                                                    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                                                  </svg>
                                                </div>
                                                <div className="dash-desig-name-wrap" style={{ minWidth: 0, flex: 1 }}>
                                                  <div className="dash-desig-name" style={{ fontSize: '13.5px', fontWeight: 700, color: '#1e293b' }}>{desigName}</div>
                                                  <div className="dash-desig-sub" style={{ fontSize: '11px', color: '#64748b' }}>
                                                    {isTA ? 'TA / Instructor (R2-R4)' : 'Regular Faculty Role'}
                                                  </div>
                                                </div>
                                              </div>
                                              <div className="dash-desig-count-box" style={{ textAlign: 'right', flexShrink: 0 }}>
                                                <span className="dash-desig-count" style={{ fontSize: '24px', fontWeight: 800, color: styling.color }}>{item.count}</span>
                                                {nativeApp && <div className="dash-desig-count-lbl">FACULTY</div>}
                                              </div>
                                            </div>

                                            <div className="dash-desig-metrics" style={{ borderTop: '1px solid #f1f5f9', paddingTop: '10px', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', textAlign: 'center' }}>
                                              <div className="dash-desig-metric" style={{ background: '#f8fafc', padding: '6px 2px', borderRadius: '6px' }}>
                                                <div style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>Assigned</div>
                                                <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>{allocHrs}h</div>
                                              </div>
                                              <div className="dash-desig-metric" style={{ background: '#f8fafc', padding: '6px 2px', borderRadius: '6px' }}>
                                                <div style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>Capacity</div>
                                                <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>{capHrs}h</div>
                                              </div>
                                              <div className="dash-desig-metric" style={{ background: '#f8fafc', padding: '6px 2px', borderRadius: '6px' }}>
                                                <div style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>Remaining</div>
                                                <div style={{ fontSize: '13px', fontWeight: 700, color: item.remainingCapacity < 0 ? '#dc2626' : item.remainingCapacity === 0 ? '#16a34a' : '#0284c7' }}>
                                                  {item.remainingCapacity ?? 0}h
                                                </div>
                                              </div>
                                            </div>

                                            {nativeApp && (
                                              <div className="nm-desig-footer">
                                                <div className="nm-desig-bar-wrap">
                                                  <div className="nm-desig-bar-track">
                                                    <div
                                                      className={`nm-desig-bar-fill${isOver ? ' is-over' : ''}`}
                                                      style={{ width: `${utilPct}%` }}
                                                    />
                                                  </div>
                                                  <span className="nm-desig-pct">{utilPct}%</span>
                                                </div>
                                                <div className="nm-desig-foot-row">
                                                  <span className={`nm-desig-status ${isOver ? 'over' : 'ok'}`}>
                                                    {isOver ? `⚠ Over by ${Math.abs(item.remainingCapacity)}h` : '✓ Within Capacity'}
                                                  </span>
                                                  <span className="nm-desig-cta">View Details →</span>
                                                </div>
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })
                                    )}
                                  </div>
                                </>
                              )}

                              {!isAdmin && (
                                <div className="dash-cards">
                                  {summaryStats.map((s) => (
                                    <div
                                      className="dash-card"
                                      key={s.label}
                                    >
                                      <div className="dash-card-icon" style={{ background: s.bg, color: s.color }}>
                                        {s.icon}
                                      </div>
                                      <div className="dash-card-info">
                                        <span className="dash-card-value" style={{ color: s.color }}>{s.value}</span>
                                        <span className="dash-card-label">{s.label}</span>
                                      </div>
                                    </div>
                                  ))}

                                  <div className="dash-card">
                                    <div className="dash-card-icon" style={{ background: '#dbeafe', color: '#3b82f6' }}>
                                      <span style={{ fontSize: '1.25rem' }}>✅</span>
                                    </div>
                                    <div className="dash-card-info">
                                      <span className="dash-card-value" style={{ color: '#3b82f6' }}>{liveCourses.length}</span>
                                      <span className="dash-card-label">Available Courses</span>
                                    </div>
                                  </div>

                                  <div className="dash-card">
                                    <div className="dash-card-icon" style={{ background: formEnabled ? '#ede9fe' : '#f3f4f6', color: formEnabled ? '#8b5cf6' : '#9ca3af' }}>
                                      <span style={{ fontSize: '1.25rem' }}>📝</span>
                                    </div>
                                    <div className="dash-card-info">
                                      <span className="dash-card-value" style={{ color: formEnabled ? '#8b5cf6' : '#9ca3af' }}>{formEnabled ? 'Open' : 'Closed'}</span>
                                      <span className="dash-card-label">Form Status</span>
                                    </div>
                                  </div>
                                </div>
                              )}

                              {/* Detailed List (Expanded) */}
                              {isAdmin && expandedCard && (() => {
                                let activeList = null;
                                let listType = 'faculty';
                                if (expandedCard === 'Overloaded Faculty') activeList = { title: 'Overloaded Faculty', data: dashboardComputed.overloadedFaculty || [], color: '#dc2626' };
                                if (expandedCard === 'Pending Faculty') activeList = { title: 'Pending Faculty', data: dashboardComputed.availableFaculty || [], color: '#ca8a04' };
                                if (expandedCard === 'Perfectly Assigned') activeList = { title: 'Perfectly Assigned Faculty', data: dashboardComputed.fullyLoadedFaculty || [], color: '#16a34a' };



                                if (!activeList) return null;

                                return (
                                  <div style={{ background: '#fff', padding: 'clamp(14px, 2.5vw, 20px)', borderRadius: '8px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)', marginBottom: '24px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderBottom: `2px solid ${activeList.color}`, paddingBottom: '12px', marginBottom: '16px' }}>
                                      <h3 style={{ margin: 0, color: activeList.color }}>{activeList.title} ({activeList.data.length})</h3>
                                      <button onClick={() => setExpandedCard(null)} style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: '#6b7280', minWidth: '34px', minHeight: '34px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>×</button>
                                    </div>
                                    {activeList.data.length === 0 ? (
                                      <p style={{ color: '#6b7280', fontStyle: 'italic' }}>No records found in this category.</p>
                                    ) : isMobile && listType === 'faculty' ? (
                                      <div className="nm-card-list">
                                        {activeList.data.map((item) => (
                                          <div key={item.empId} className="nm-card">
                                            <div className="nm-card-head">
                                              <div className="nm-card-title-wrap">
                                                <h4 className="nm-card-title">{item.name}</h4>
                                                <div className="nm-card-sub">
                                                  <span>ID: <strong>{item.empId}</strong></span>
                                                  <span>{item.designation || 'Faculty'}</span>
                                                </div>
                                              </div>
                                            </div>
                                            <div className="nm-metrics-grid cols-3">
                                              <div className="nm-metric-tile">
                                                <span className="nm-metric-label">Capacity</span>
                                                <span className="nm-metric-val">{item.capacity}h</span>
                                              </div>
                                              <div className="nm-metric-tile">
                                                <span className="nm-metric-label">Assigned</span>
                                                <span className="nm-metric-val" style={{ color: activeList.color }}>{item.assignedHours}h</span>
                                              </div>
                                              <div className="nm-metric-tile">
                                                <span className="nm-metric-label">Remaining</span>
                                                <span className="nm-metric-val" style={{ color: item.overloadStatus === 'Overload' ? '#dc2626' : item.pendingLoad > 0 ? '#ca8a04' : '#16a34a' }}>
                                                  {item.pendingLoad > 0 ? `+${item.pendingLoad}h` : `${item.pendingLoad}h`}
                                                </span>
                                              </div>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    ) : (
                                      <div style={{ overflowX: 'auto' }}>
                                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
                                          <thead>
                                            <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                                              {listType === 'faculty' ? (
                                                <>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>Emp ID</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>Name</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>Designation</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Capacity</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Assigned</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Remaining</th>
                                                </>
                                              ) : (
                                                <>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>Course ID</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>Subject Code</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>Subject Name</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Year</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Allocated Sections</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Pending Sections</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Assigned Faculty</th>
                                                  <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Status</th>
                                                </>
                                              )}
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {activeList.data.map((item, i) => (
                                              <tr key={listType === 'faculty' ? item.empId : `${item.courseId}_${item.year}_${item.section}`} style={{ background: i % 2 === 0 ? '#fff' : '#f9fafb', color: '#000' }}>
                                                {listType === 'faculty' ? (
                                                  <>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', fontWeight: 500 }}>{item.empId}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>{item.name}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', color: '#4b5563' }}>{item.designation || '—'}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600 }}>{item.capacity}h</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600, color: activeList.color }}>{item.assignedHours}h</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600, color: item.overloadStatus === 'Overload' ? '#dc2626' : item.pendingLoad > 0 ? '#ca8a04' : '#16a34a' }}>
                                                      {item.pendingLoad > 0 ? `+${item.pendingLoad}h` : `${item.pendingLoad}h`}
                                                    </td>
                                                  </>
                                                ) : (
                                                  <>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', fontWeight: 500 }}>{item.courseId}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>{item.subjectCode}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>{item.subjectName}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600 }}>{item.year}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600, color: '#16a34a' }}>{item.allocatedSections || '-'}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600, color: '#ef4444' }}>{item.remainingSections || '-'}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600 }}>{item.assignedFaculty}</td>
                                                    <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600, color: activeList.color }}>
                                                      {item.status}
                                                    </td>
                                                  </>
                                                )}
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}

                              {/* ── Features Section (Overloaded Faculty removed) ── */}

                              {/* Overloaded Faculty Modal */}
                              {isAdmin && showOverloadedModal && (
                                <OverloadedFacultyModal isOpen={showOverloadedModal} onClose={() => setShowOverloadedModal(false)} selectedSemester={selectedSemester} selectedAcademicYear={selectedAcademicYear} />
                              )}

                              {!isAdmin && (
                                <>
                                  {/* Faculty Dashboard Content */}


                                  {/* System Information */}
                                  <div className="faculty-dashboard-card">
                                    <div className="faculty-dashboard-header">
                                      <span className="faculty-dashboard-title">ℹ️ System Information</span>
                                    </div>
                                    <div className="dash-alert-wrap">
                                      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '8px 16px', fontSize: '0.9rem', color: '#666', padding: '12px 16px' }}>
                                        <span><strong>Employee ID:</strong></span>
                                        <span>{user?.id || user?.empId || '—'}</span>
                                        <span><strong>Name:</strong></span>
                                        <span>{user?.name || '—'}</span>
                                        <span><strong>Role:</strong></span>
                                        <span>Faculty</span>
                                        <span><strong>Form Status:</strong></span>
                                        <span>{formEnabled ? '✅ Open' : '❌ Closed'}</span>
                                        <span><strong>Edit Status:</strong></span>
                                        <span>{editEnabled ? '✅ Allowed' : '❌ Not Allowed'}</span>
                                      </div>
                                    </div>
                                  </div>
                                </>
                              )}
                              </>
                              )}

                              {/* Expanded list renders seamlessly below mobile Inkora overview when tapped */}
                              {isMobile && isAdmin && expandedCard && (() => {
                                let activeList = null;
                                if (expandedCard === 'Overloaded Faculty') activeList = { title: 'Overloaded Faculty', data: dashboardComputed.overloadedFaculty || [], color: '#dc2626' };
                                if (expandedCard === 'Pending Faculty') activeList = { title: 'Pending Faculty', data: dashboardComputed.availableFaculty || [], color: '#ca8a04' };
                                if (expandedCard === 'Perfectly Assigned') activeList = { title: 'Perfectly Assigned Faculty', data: dashboardComputed.fullyLoadedFaculty || [], color: '#16a34a' };
                                if (!activeList) return null;
                                return (
                                  <div className="ik-expanded-panel">
                                    <div className="ik-expanded-head">
                                      <h3 style={{ color: activeList.color }}>{activeList.title} ({activeList.data.length})</h3>
                                      <button type="button" onClick={() => setExpandedCard(null)} aria-label="Close">✕</button>
                                    </div>
                                    {activeList.data.length === 0 ? (
                                      <div className="ik-grouped-empty">No records in this category.</div>
                                    ) : (
                                      <div className="nm-card-list">
                                        {activeList.data.map((item) => (
                                          <div key={item.empId} className="nm-card">
                                            <div className="nm-card-head">
                                              <div className="nm-card-title-wrap">
                                                <h4 className="nm-card-title">{item.name}</h4>
                                                <div className="nm-card-sub">
                                                  <span>ID: <strong>{item.empId}</strong></span>
                                                  <span>{item.designation || 'Faculty'}</span>
                                                </div>
                                              </div>
                                            </div>
                                            <div className="nm-metrics-grid cols-3">
                                              <div className="nm-metric-tile">
                                                <span className="nm-metric-label">Capacity</span>
                                                <span className="nm-metric-val">{item.capacity}h</span>
                                              </div>
                                              <div className="nm-metric-tile">
                                                <span className="nm-metric-label">Assigned</span>
                                                <span className="nm-metric-val" style={{ color: activeList.color }}>{item.assignedHours}h</span>
                                              </div>
                                              <div className="nm-metric-tile">
                                                <span className="nm-metric-label">Remaining</span>
                                                <span className="nm-metric-val" style={{ color: item.overloadStatus === 'Overload' ? '#dc2626' : item.pendingLoad > 0 ? '#ca8a04' : '#16a34a' }}>
                                                  {item.pendingLoad > 0 ? `+${item.pendingLoad}h` : `${item.pendingLoad}h`}
                                                </span>
                                              </div>
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </main>}
          </Suspense>
        </div>{/* end dash-page */}
      </div>{/* end dash-layout */}
      {/* -- Section management modal -- */}
      {sectionModal && (
        <div className="cp-overlay" onClick={closeSectionModal}>
          <div className="cp-modal cp-modal-sm" onClick={e => e.stopPropagation()} style={{ maxWidth: 380 }}>
            <div className="cp-modal-head">
              <h3>
                {sectionModal.mode === 'add' && `Add Section - ${sectionYear}`}
                {sectionModal.mode === 'rename' && `Rename Section '${sectionModal.section}'`}
                {sectionModal.mode === 'delete' && `Delete Section '${sectionModal.section}'`}
              </h3>
              <button className="cp-modal-x" onClick={closeSectionModal}>×</button>
            </div>
            <div className="cp-modal-body">
              {sectionModal.mode === 'delete' ? (
                <p style={{ margin: 0 }}>
                  Remove section <strong>{sectionModal.section}</strong> from <strong>{sectionYear}</strong>? This cannot be undone.
                </p>
              ) : (
                <input
                  autoFocus
                  className="cp-input"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                  placeholder={sectionModal.mode === 'add' ? 'Section name / number...' : 'New section name...'}
                  value={sectionModal.input}
                  onChange={e => setSectionModal(prev => ({ ...prev, input: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') confirmSectionModal(); if (e.key === 'Escape') closeSectionModal(); }}
                />
              )}
            </div>
            <div className="cp-modal-foot">
              <button className="cp-btn cp-btn-cancel" onClick={closeSectionModal}>Cancel</button>
              {sectionModal.mode === 'delete'
                ? <button className="cp-btn cp-btn-danger" onClick={confirmSectionModal}>Yes, Delete</button>
                : <button className="cp-btn cp-btn-save" onClick={confirmSectionModal}>
                  {sectionModal.mode === 'add' ? 'Add' : 'Rename'}
                </button>
              }
            </div>
          </div>
        </div>
      )}

      <MobileBottomNav
        items={mobileDockItems}
        primaryKeys={mobilePrimaryKeys}
        activeKey={activeNav}
        onSelect={(item) => {
          if (item.path) {
            navigate(item.path);
          } else {
            handleNavClick(item.key);
          }
        }}
        showFab={isAdmin}
        fabKey="workload"
        onFabClick={() => handleNavClick('workload')}
        fabLabel="Open Workload"
        roleLabel={isAdmin ? 'Administrator Features' : 'Faculty Features'}
        userName={user?.name}
        userEmpId={user?.id || user?.empId || ''}
        canSwitchRole={Boolean(user?.canAccessAdmin)}
        onSwitchRole={() => { setDashMode(null); setActiveNav('dashboard'); }}
        onLogout={onLogout}
        periodLabel={selectedAcademicYear ? `${selectedAcademicYear} · ${selectedSemester || 'ODD'}` : ''}
      />
    </div>
  );
};

export default Dashboard;


