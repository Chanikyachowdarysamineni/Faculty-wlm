import React, { useState, useMemo, useEffect, useCallback } from 'react';
import API from './config';
import { fetchAllPages, authJsonHeaders } from './utils/apiFetchAll';
import { useSharedData } from './DataContext';
import { useAcademicPeriod } from './AcademicPeriodContext';
import { exportAsCSV, exportAsExcel, exportAsPDF, downloadBlob } from './utils/exportUtils';
import './FacultyFormPage.css';
import { useToast } from './Toast';
import { useMobileExperience } from './utils/mobileApp';

const toRoman = (val) => {
  if (!val) return '';
  const map = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV', 'I': 'I', 'II': 'II', 'III': 'III', 'IV': 'IV' };
  return map[String(val).trim()] || String(val);
};

const FacultyFormPage = ({
  formEnabled, setFormEnabled,
  editEnabled, setEditEnabled,
  submissions, onSubmit, onUpdateSubmission, onDeleteSubmission,
  isAdmin, currentUser,
}) => {
  const isMobile = useMobileExperience();
  const { faculty: contextFaculty, courses: contextCourses, designations: contextDesignations, setDesignations, systemConfig } = useSharedData();
  const { selectedSemester, selectedAcademicYear } = useAcademicPeriod();
  const { showToast } = useToast();
  const activeYearsRaw = (systemConfig?.years || []).filter(y => y.isActive && y.value !== 'Other').map(y => y.value);
  const distinctCourseYears = Array.from(new Set((contextCourses || []).map(c => c.year).filter(Boolean)));
  const YEARS_ORDER = Array.from(new Set([...activeYearsRaw, ...distinctCourseYears])).filter(y => y !== 'Other');
  const DEFAULT_PROGRAMS = ['B.Tech', 'M.Tech'];
  const PROGRAMS = useMemo(() => {
    const configProg = (systemConfig?.programs || [])
      .filter(c => c && (typeof c === 'string' ? true : c.isActive !== false))
      .map(c => (typeof c === 'string' ? c : (c.value || c.name || c.label)))
      .filter(Boolean);
    const distinctCoursePrograms = Array.from(new Set((contextCourses || []).map(c => c.program).filter(Boolean)));
    return Array.from(new Set([...DEFAULT_PROGRAMS, ...configProg, ...distinctCoursePrograms])).filter(Boolean);
  }, [systemConfig?.programs, contextCourses]);
  
  // Auto-fill empId for logged-in faculty
  const currentEmpId = currentUser?.id || currentUser?.empId || '';
  const initialEmpId = !isAdmin && currentEmpId ? currentEmpId : '';
  const [empIdInput, setEmpIdInput]   = useState(initialEmpId);
  const [prefs, setPrefs]             = useState(['', '', '', '', '']);
  const [errors, setErrors]           = useState({});
  const [submitted, setSubmitted]     = useState(false);
  const [submittedLabel, setSubmittedLabel] = useState('submitted'); // 'submitted' | 'updated'
  const [editMode, setEditMode]       = useState(false);  // true = updating existing
  const [editTargetId, setEditTargetId] = useState(null); // id of submission being edited
  const [activeTab, setActiveTab]     = useState('form'); // 'form' | 'submissions'
  const [search, setSearch]           = useState('');
  const [expandRow, setExpandRow]     = useState(null);
  const [saving, setSaving]           = useState(false);
  const [apiError, setApiError]       = useState('');
  const [readApiError, setReadApiError] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [masterLoading, setMasterLoading] = useState(false);
  const [empOtherDetails, setEmpOtherDetails] = useState({ empId: '', name: '', designation: '' });
  const [prefsOther, setPrefsOther]   = useState(['', '', '', '', '']);
  const [facultyList, setFacultyList] = useState([]);
  const [courseList, setCourseList] = useState([]);
  const [designations, setLocalDesignations] = useState([]);
  const [exportLoading, setExportLoading] = useState(false);
  const [exportError, setExportError] = useState('');
  // Admin faculty search
  const [facultySearch, setFacultySearch] = useState('');
  const [showFacultyDropdown, setShowFacultyDropdown] = useState(false);
  const [submissionFilter, setSubmissionFilter] = useState('all'); // 'all' | 'submitted' | 'notsubmitted'

  // ── Preference Analysis State ────────────────────
  const [analysisCourseId, setAnalysisCourseId] = useState('all');
  const [analysisPrefLevel, setAnalysisPrefLevel] = useState('all'); // 'all' | '1' | '2' | '3' | '4' | '5'
  const [analysisSearch, setAnalysisSearch] = useState('');
  const [analysisData, setAnalysisData] = useState(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [analysisExportLoading, setAnalysisExportLoading] = useState(false);

  // Sync shared context data to local state
  useEffect(() => {
    if (contextFaculty) {
      setFacultyList(contextFaculty);
    }
    if (contextCourses) {
      setCourseList(contextCourses);
    }
    setLastSyncedAt(new Date());
  }, [contextFaculty, contextCourses]);

  // Fetch designations
  useEffect(() => {
    const fetchDesignations = async () => {
      try {
        const res = await fetch(`${API}/deva/designations`, { headers: authHeaders() });
        const data = await res.json();
        if (data.success && Array.isArray(data.data)) {
           setLocalDesignations(data.data);
           if (setDesignations) setDesignations(data.data);
        }
      } catch (err) {
        console.error('Failed to fetch designations', err);
      }
    };
    
    if (Array.isArray(contextDesignations) && contextDesignations.length > 0) {
      setLocalDesignations(contextDesignations);
    } else {
      fetchDesignations();
    }
  }, [contextDesignations, setDesignations]);

  const authHeaders = () => ({
    ...authJsonHeaders(),
  });

  const formatSyncedAt = useCallback((date) => {
    if (!date) return 'Not synced yet';
    return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }, []);

  // Close faculty search dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (!e.target.closest('.ff-faculty-search-wrap')) {
        setShowFacultyDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Filtered faculty list for search dropdown
  const facultySearchResults = useMemo(() => {
    const q = facultySearch.trim().toLowerCase();
    if (!q) return facultyList.slice(0, 8); // Show first 8 when no query
    return facultyList.filter(f =>
      f.empId.toLowerCase().includes(q) ||
      f.name.toLowerCase().includes(q) ||
      (f.designation || '').toLowerCase().includes(q) ||
      (f.mobile || '').includes(q)
    ).slice(0, 12);
  }, [facultySearch, facultyList]);

  // Load master data (faculty and courses) from API
  const loadMasterData = useCallback(async ({ silent = true } = {}) => {
    if (!silent) setMasterLoading(true);
    setReadApiError('');
    try {
      const headers = authHeaders();
      const [fReq, cReq] = await Promise.allSettled([
        fetchAllPages('/deva/faculty', { semester: selectedSemester, academicYear: selectedAcademicYear, academicYear: selectedAcademicYear }, { headers }),
        fetchAllPages('/deva/courses', { semester: selectedSemester, academicYear: selectedAcademicYear, academicYear: selectedAcademicYear }, { headers }),
      ]);
      const facultyOk = fReq.status === 'fulfilled';
      const coursesOk = cReq.status === 'fulfilled';
      if (facultyOk) setFacultyList(Array.isArray(fReq.value.data) ? fReq.value.data : []);
      if (coursesOk) setCourseList(Array.isArray(cReq.value.data) ? cReq.value.data : []);
      setLastSyncedAt(new Date());
    } catch (err) {
      console.error('Master data load error:', err);
      if (!silent) setReadApiError('Failed to load master data. Please check your connection.');
    } finally {
      if (!silent) setMasterLoading(false);
    }
  }, [selectedSemester, selectedAcademicYear]);

  // Real-time synchronization
  useEffect(() => {
    const handleReload = () => {
      loadMasterData({ silent: true });
    };
    window.addEventListener('wlm:courses_reload', handleReload);
    window.addEventListener('wlm:faculty_reload', handleReload);
    return () => {
      window.removeEventListener('wlm:courses_reload', handleReload);
      window.removeEventListener('wlm:faculty_reload', handleReload);
    };
  }, [loadMasterData]);

  const foundFaculty = useMemo(
    () => facultyList.find(f => f.empId === empIdInput.trim()),
    [empIdInput, facultyList]
  );

  // Existing submission for the currently typed empId — scoped to selected semester + academicYear
  // so ODD and EVEN submissions are independent and prior year submissions don't block current year
  const existingSubmission = useMemo(
    () => submissions.find(s =>
      s.empId === empIdInput.trim() &&
      (!selectedSemester || !s.semester || s.semester === selectedSemester) &&
      (!selectedAcademicYear || !s.academicYear || s.academicYear === selectedAcademicYear)
    ),
    [empIdInput, submissions, selectedSemester, selectedAcademicYear]
  );

  // ── Validation ──────────────────────────────────
  const validate = () => {
    const e = {};
    if (!empIdInput.trim())                                                       e.empId = 'Employee ID is required.';
    else if (empIdInput === '__other__' && !empOtherDetails.empId.trim())          e.empId = 'Type the employee ID.';
    else if (empIdInput !== '__other__' && !foundFaculty)                          e.empId = 'Employee ID not found in faculty records.';
    const filled    = prefs.filter(p => p !== '' && p !== '__other__');
    const uniqueSet = new Set(filled);
    if (filled.length === 0)              e.prefs = 'Select at least 1 preference.';
    else if (uniqueSet.size !== filled.length) e.prefs = 'Duplicate preferences are not allowed.';
    return e;
  };

  // ── Start editing an existing submission ───────────
  
  const startNewSubmission = (empId) => {
    setEmpIdInput(empId);
    setFacultySearch('');
    setPrefs(['', '', '', '', '']);
    setEditMode(false);
    setEditTargetId(null);
    setErrors({});
    setSubmitted(false);
    setActiveTab('form');
  };

  const startEditing = (sub) => {
    const fac = facultyList.find(f => f.empId === sub.empId);
    setEmpIdInput(sub.empId);
    setFacultySearch(fac ? `[${fac.empId}] ${fac.name}` : sub.empId);
    const filled = [...sub.prefs.map(String)];
    while (filled.length < 5) filled.push('');
    setPrefs(filled);
    setEditMode(true);
    setEditTargetId(sub.id);
    setErrors({});
    setSubmitted(false);
    setActiveTab('form');
  };

const cancelEdit = () => {
    setEditMode(false);
    setEditTargetId(null);
    setPrefs(['', '', '', '', '']);
    setErrors({});
  };

  // ── Submit / Update handler ──────────────────────
  const handleSubmit = async () => {
    const e = validate();
    if (Object.keys(e).length > 0) { setErrors(e); return; }
    setApiError('');
    setSaving(true);

    const targetEmpId = foundFaculty?.empId || empIdInput.trim();
    const cleanedPrefs = prefs.filter(p => p && p !== '__other__').map(Number).filter(n => Number.isInteger(n) && n > 0);
    if (editMode) {
      // PUT /api/submissions/by-faculty/:empId
      try {
        const res  = await fetch(`${API}/deva/submissions/by-faculty/${encodeURIComponent(targetEmpId)}?semester=${selectedSemester}&academicYear=${selectedAcademicYear}`, {
          method: 'PUT', headers: authHeaders(),
          body: JSON.stringify({ prefs: cleanedPrefs }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) { 
          const msg = data?.message || 'Update failed.';
          showToast({ type: 'error', message: msg, errors: data?.errors || [] });
          if (data?.errors?.length) {
            const errMap = {};
            data.errors.forEach(e => { errMap[e.field] = e.message; });
            setErrors(errMap);
          }
          setSaving(false); 
          return; 
        }
        const updatedSubmission = data?.data;
        if (!updatedSubmission) {
          showToast({ type: 'error', message: 'Server returned invalid submission data.' });
          setSaving(false);
          return;
        }
        onUpdateSubmission(updatedSubmission);
        setEditMode(false);
        setEditTargetId(null);
        setSubmittedLabel('updated');
        setSubmitted(true);
        setPrefs(['', '', '', '', '']);
        setErrors({});
      } catch (err) { 
        showToast({ type: 'error', message: err.message || 'Network error. Please try again.' }); 
      }
      setSaving(false);
      return;
    }

    // New submission — POST /api/submissions
    if (existingSubmission && !isAdmin) {
      setErrors({ empId: 'This faculty already submitted. Click "Edit Submission" to update it.' });
      setSaving(false);
      return;
    }
    try {
      const effectiveFaculty = empIdInput === '__other__'
        ? { empId: empOtherDetails.empId.trim(), name: empOtherDetails.name || empOtherDetails.empId, designation: empOtherDetails.designation || 'Other', mobile: '' }
        : foundFaculty;
      const res  = await fetch(`${API}/deva/submissions`, {
        method: 'POST', headers: authHeaders(),
        body: JSON.stringify({
          empId:       effectiveFaculty.empId,
          prefs:       prefs.filter(p => p !== '' && p !== '__other__').map(Number),
          empName:     effectiveFaculty.name,
          designation: effectiveFaculty.designation,
          mobile:      effectiveFaculty.mobile,
          semester: selectedSemester, academicYear: selectedAcademicYear,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) { 
        const msg = data?.message || 'Submission failed.';
        showToast({ type: 'error', message: msg, errors: data?.errors || [] });
        if (data?.errors?.length) {
          const errMap = {};
          data.errors.forEach(e => { errMap[e.field] = e.message; });
          setErrors(errMap);
        }
        setSaving(false); 
        return; 
      }
      const newSubmission = data?.data;
      if (!newSubmission) {
        showToast({ type: 'error', message: 'Server returned invalid submission data.' });
        setSaving(false);
        return;
      }
      if (existingSubmission) {
        onUpdateSubmission(newSubmission);
        setSubmittedLabel('updated');
      } else {
        onSubmit(newSubmission);
        setSubmittedLabel('submitted');
      }
      setSubmitted(true);
      setEmpIdInput(initialEmpId);
      setPrefs(['', '', '', '', '']);
      setErrors({});
    } catch (err) { 
      showToast({ type: 'error', message: err.message || 'Network error. Please try again.' }); 
    }
    setSaving(false);
  };

  // ── Helpers ─────────────────────────────────────
  const getCourse   = cid => courseList.find(c => String(c.id) === String(cid));
  const ltpcLabel   = cid => {
    const c = getCourse(cid);
    return c ? `L:${c.L} T:${c.T} P:${c.P} C:${c.C}` : '';
  };

  // Calculate not-submitted faculty
  const notSubmittedFaculty = useMemo(() => {
    const submittedEmpIds = new Set(submissions.map(s => s.empId));
    return facultyList.filter(f => !submittedEmpIds.has(f.empId));
  }, [facultyList, submissions]);

  const filteredSubs = useMemo(() => {
    const q = search.toLowerCase();
    
    let data = [];
    if (submissionFilter === 'submitted') {
      // Show only submitted
      data = submissions.filter(s =>
        !q || s.empId.includes(q) || s.empName.toLowerCase().includes(q)
      );
    } else if (submissionFilter === 'notsubmitted') {
      // Show only not-submitted (as faculty objects)
      data = notSubmittedFaculty.filter(f =>
        !q || f.empId.includes(q) || f.name.toLowerCase().includes(q)
      );
    } else {
      // Show all submissions
      data = submissions.filter(s =>
        !q || s.empId.includes(q) || s.empName.toLowerCase().includes(q)
      );
    }
    
    return data;
  }, [submissions, notSubmittedFaculty, search, submissionFilter]);

  // ── Preference Analysis Handlers ─────────────────
  const fetchPreferenceAnalysis = useCallback(async () => {
    if (!selectedAcademicYear) return;
    setAnalysisLoading(true);
    setAnalysisError('');
    try {
      const params = new URLSearchParams();
      params.append('academicYear', selectedAcademicYear);
      params.append('semester', selectedSemester);
      if (analysisCourseId && analysisCourseId !== 'all') params.append('courseId', analysisCourseId);
      if (analysisPrefLevel && analysisPrefLevel !== 'all') params.append('preferenceLevel', analysisPrefLevel);
      if (analysisSearch && analysisSearch.trim()) params.append('search', analysisSearch.trim());

      const res = await fetch(`${API}/deva/submissions/preference-analysis?${params.toString()}`, {
        headers: authHeaders()
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to load preference analysis');
      setAnalysisData(json.data);
    } catch (err) {
      console.error('[PreferenceAnalysis] Fetch error:', err);
      setAnalysisError(err.message || 'Failed to load preference analysis.');
    } finally {
      setAnalysisLoading(false);
    }
  }, [selectedAcademicYear, selectedSemester, analysisCourseId, analysisPrefLevel, analysisSearch]);

  useEffect(() => {
    if (activeTab === 'analysis') {
      fetchPreferenceAnalysis();
    }
  }, [activeTab, fetchPreferenceAnalysis]);

  const handleAnalysisExport = async (format) => {
    setAnalysisExportLoading(true);
    try {
      const params = new URLSearchParams();
      params.append('academicYear', selectedAcademicYear);
      params.append('semester', selectedSemester);
      if (analysisCourseId && analysisCourseId !== 'all') params.append('courseId', analysisCourseId);
      if (analysisPrefLevel && analysisPrefLevel !== 'all') params.append('preferenceLevel', analysisPrefLevel);
      if (analysisSearch && analysisSearch.trim()) params.append('search', analysisSearch.trim());
      params.append('format', format);

      const res = await fetch(`${API}/deva/submissions/preference-analysis?${params.toString()}`, {
        method: 'GET',
        headers: authHeaders(),
      });
      if (!res.ok) {
        throw new Error(`Export failed with status ${res.status}`);
      }

      const contentDisposition = res.headers.get('content-disposition');
      let filename = `faculty_preference_analysis_${selectedAcademicYear}_${selectedSemester}_${new Date().toISOString().split('T')[0]}.${format === 'excel' ? 'xlsx' : 'csv'}`;
      if (contentDisposition) {
        const match = contentDisposition.match(/filename="?([^"]+)"?/);
        if (match && match[1]) filename = match[1];
      }

      const blob = await res.blob();
      await downloadBlob(blob, filename);
      showToast({ type: 'success', message: `Preference analysis exported as ${format.toUpperCase()} successfully.` });
    } catch (err) {
      console.error('[FacultyFormPage] Preference export error:', err);
      showToast({ type: 'error', message: err.message || 'Export failed.' });
    } finally {
      setAnalysisExportLoading(false);
    }
  };

  // ── Export handlers ─────────────────────────────
  const handleExport = async (format) => {
    setExportLoading(true);
    setExportError('');
    try {
      const res = await fetch(`${API}/deva/submissions/export?format=${format}&semester=${selectedSemester}&academicYear=${selectedAcademicYear}`, {
        method: 'GET',
        headers: authHeaders(),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || `Export failed with status ${res.status}`);
      }

      // Get filename from header if available
      const contentDisposition = res.headers.get('content-disposition');
      let filename = `faculty_form_submissions_${selectedAcademicYear}_${selectedSemester}_${new Date().toISOString().split('T')[0]}.${format === 'excel' ? 'xlsx' : 'csv'}`;
      if (contentDisposition) {
        const match = contentDisposition.match(/filename="?([^"]+)"?/);
        if (match && match[1]) filename = match[1];
      }

      // Download file
      const blob = await res.blob();
      await downloadBlob(blob, filename);
      showToast({ type: 'success', message: format === 'excel' ? 'Excel workbook exported successfully with two sheets.' : 'CSV exported successfully.' });
    } catch (err) {
      console.error('[FacultyFormPage] Export error:', err);
      setExportError(err.message || 'Export failed. Please try again.');
      showToast({ type: 'error', message: err.message || 'Export failed. Please try again.' });
    } finally {
      setExportLoading(false);
    }
  };

  // ═══════════════════════════════════════════════
  return (
    <div className="ff-wrapper">

      {/* ── Top bar ── */}
      <div className="ff-topbar">
        <div className="ff-topbar-left">
          <h2 className="ff-heading">Faculty Form</h2>
          <span className="ff-sync-pill">Last synced: {formatSyncedAt(lastSyncedAt)}</span>
          <span className={`ff-status-pill ${formEnabled ? 'ff-open' : 'ff-closed'}`}>
            {formEnabled ? '🟢 Form Open' : '🔴 Form Closed'}
          </span>
          <span className={`ff-status-pill ${editEnabled ? 'ff-edit-on' : 'ff-edit-off'}`}>
            {editEnabled ? '✏️ Edit On' : '🔒 Edit Off'}
          </span>
        </div>
        <div className="ff-topbar-right">
          <button className="ff-toggle-btn ff-sync-btn" onClick={() => loadMasterData({ silent: false })}>
            {masterLoading ? 'Syncing…' : '↻ Retry Sync'}
          </button>
          {isAdmin && (
            <>
              <button
                className={`ff-toggle-btn ${editEnabled ? 'ff-toggle-disable' : 'ff-toggle-enable'}`}
                onClick={async () => {
                  const next = !editEnabled;
                  setEditEnabled(next);
                  try {
                    const res = await fetch(`${API}/deva/settings/edit-status`, {
                      method: 'PUT', headers: authHeaders(),
                      body: JSON.stringify({ editEnabled: next, semester: selectedSemester, academicYear: selectedAcademicYear }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.message || 'Failed to update edit status');
                    showToast({ type: 'success', message: 'Edit status updated successfully' });
                  } catch (err) {
                    setEditEnabled(!next); // rollback
                    showToast({ type: 'error', message: err.message || 'Error updating edit status' });
                  }
                }}
                title={editEnabled ? 'Prevent faculty from editing submitted preferences' : 'Allow faculty to edit submitted preferences'}
              >
                {editEnabled ? '✏️ Disable Edit' : '✏️ Enable Edit'}
              </button>
              <button
                className={`ff-toggle-btn ${formEnabled ? 'ff-toggle-disable' : 'ff-toggle-enable'}`}
                onClick={async () => {
                  const next = !formEnabled;
                  setFormEnabled(next);
                  try {
                    const res = await fetch(`${API}/deva/settings/form-status`, {
                      method: 'PUT', headers: authHeaders(),
                      body: JSON.stringify({ formEnabled: next, semester: selectedSemester, academicYear: selectedAcademicYear }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.message || 'Failed to update form status');
                    showToast({ type: 'success', message: 'Form status updated successfully' });
                  } catch (err) {
                    setFormEnabled(!next); // rollback
                    showToast({ type: 'error', message: err.message || 'Error updating form status' });
                  }
                }}
              >
                {formEnabled ? '🔒 Disable Form' : '🔓 Enable Form'}
              </button>
            </>
          )}
          <div className="ff-tab-group">
            <button
              className={`ff-tab${activeTab === 'form' ? ' ff-tab-active' : ''}`}
              onClick={() => setActiveTab('form')}
            >
              Submit Preferences
            </button>
            {isAdmin && (
              <>
                <button
                  className={`ff-tab${activeTab === 'submissions' ? ' ff-tab-active' : ''}`}
                  onClick={() => setActiveTab('submissions')}
                >
                  All Submissions
                  {submissions.length > 0 && (
                    <span className="ff-tab-badge">{submissions.length}</span>
                  )}
                </button>
                <button
                  className={`ff-tab${activeTab === 'analysis' ? ' ff-tab-active' : ''}`}
                  onClick={() => setActiveTab('analysis')}
                >
                  📊 Preference Analysis
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {readApiError && (
        <div className="ff-banner ff-banner-error">
          <span>⚠️ {readApiError}</span>
          <button className="ff-error-retry" onClick={() => loadMasterData({ silent: false })}>Retry</button>
        </div>
      )}

      {/* ═══════════════════════════════════════════
          TAB 1 — FORM
      ═══════════════════════════════════════════ */}
      {activeTab === 'form' && (
        <div className="ff-form-panel">

          {/* ── Faculty identity banner (non-admin) ── */}
          {!isAdmin && foundFaculty && (
            <div className="ff-identity-banner">
              <div className="ff-identity-avatar">
                {foundFaculty.name.trim()[0].toUpperCase()}
              </div>
              <div className="ff-identity-info">
                <div className="ff-identity-name">{foundFaculty.name}</div>
                <div className="ff-identity-meta">
                  <span className="ff-identity-chip ff-id-chip">ID&nbsp;{foundFaculty.empId}</span>
                  <span className="ff-identity-chip ff-desig-chip">{foundFaculty.designation}</span>
                  {foundFaculty.mobile && (
                    <span className="ff-identity-chip ff-mob-chip">📱&nbsp;{foundFaculty.mobile}</span>
                  )}
                </div>
              </div>
              <div className="ff-identity-lock">
                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                  <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                </svg>
                Profile locked
              </div>
            </div>
          )}

          {!formEnabled && !editMode && (
            <div className="ff-banner ff-banner-disabled">
              🔴&nbsp; This form is currently <strong>disabled</strong> by the administrator.
              Faculty cannot submit preferences at this time.
            </div>
          )}

          {submitted && (
            <div className="ff-banner ff-banner-success">
              ✅&nbsp; Preferences <strong>{submittedLabel}</strong> successfully!
              <button className="ff-banner-close" onClick={() => setSubmitted(false)}>✕</button>
            </div>
          )}

          {/* Existing submission notice — show only when NOT in edit mode */}
          {!editMode && existingSubmission && foundFaculty && (
            <div className={`ff-banner ${(isAdmin || (formEnabled && editEnabled)) ? 'ff-banner-warning' : 'ff-banner-disabled'}`}>
              {(isAdmin || (formEnabled && editEnabled)) ? (
                <>
                  ✏️&nbsp; <strong>{foundFaculty.name}</strong> already has a submission.
                  <button
                    className="ff-edit-submission-btn"
                    onClick={() => startEditing(existingSubmission)}
                  >
                    Edit Submission
                  </button>
                </>
              ) : (
                <>🔒&nbsp; <strong>{foundFaculty.name}</strong> already submitted. {!formEnabled ? 'The form is currently closed.' : <>Editing is currently <strong>disabled</strong> by the administrator.</>}</>
              )}
            </div>
          )}

          {/* Edit mode active notice */}
          {editMode && (
            <div className="ff-banner ff-banner-edit">
              ✏️&nbsp; Editing submission for <strong>{foundFaculty?.name}</strong>. Update preferences and click <strong>Update Preferences</strong>.
              <button className="ff-banner-close" onClick={cancelEdit} title="Cancel edit">✕ Cancel</button>
            </div>
          )}

          <div className={`ff-card${(!formEnabled && !editMode && !isAdmin) ? ' ff-card-locked' : ''}`}>

            {/* ── Faculty identification (admin enters ID; faculty sees locked banner above) ── */}
            {isAdmin && (
              <>
                <div className="ff-section-title">Faculty Identification</div>
                <div className="ff-id-row">
                  <div className="ff-fg">
                    <label>Employee ID *</label>
                  {/* Admin faculty search input */}
                  {editMode ? (
                    <input value={empIdInput} readOnly className="ff-readonly" />
                  ) : (
                    <div className="ff-faculty-search-wrap">
                      <div className="ff-faculty-search-input-wrap">
                        <svg className="ff-faculty-search-icon" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                        </svg>
                        <input
                          className="ff-faculty-search-input"
                          placeholder="Search by ID, name, designation, mobile…"
                          value={facultySearch}
                          disabled={!formEnabled && !editMode && !isAdmin}
                          autoComplete="off"
                          onChange={e => {
                            setFacultySearch(e.target.value);
                            setShowFacultyDropdown(true);
                            if (!e.target.value.trim()) {
                              setEmpIdInput('');
                            }
                          }}
                          onFocus={() => setShowFacultyDropdown(true)}
                        />
                        {facultySearch && (
                          <button className="ff-faculty-search-clear" onClick={() => {
                            setFacultySearch('');
                            setEmpIdInput('');
                            setEmpOtherDetails({ empId: '', name: '', designation: '' });
                            setErrors({});
                            setShowFacultyDropdown(false);
                          }}>✕</button>
                        )}
                      </div>
                      {showFacultyDropdown && (
                        <div className="ff-faculty-dropdown">
                          {facultySearchResults.length === 0 ? (
                            <>
                              <div className="ff-faculty-dropdown-empty">No faculty found for "{facultySearch}"</div>
                              <div
                                className="ff-faculty-dropdown-item ff-faculty-other"
                                onMouseDown={() => {
                                  setEmpIdInput('__other__');
                                  setFacultySearch('Other…');
                                  setShowFacultyDropdown(false);
                                  setErrors({});
                                }}
                              >
                                <span className="ff-faculty-item-id">+</span>
                                <span className="ff-faculty-item-name">Enter manually (Other)</span>
                              </div>
                            </>
                          ) : (
                            <>
                              {facultySearchResults.map(f => (
                                <div
                                  key={f.empId}
                                  className={`ff-faculty-dropdown-item${empIdInput === f.empId ? ' ff-faculty-item-selected' : ''}`}
                                  onMouseDown={() => {
                                    setEmpIdInput(f.empId);
                                    setFacultySearch(`[${f.empId}] ${f.name}`);
                                    setShowFacultyDropdown(false);
                                    setEmpOtherDetails({ empId: '', name: '', designation: '' });
                                    setErrors({});
                                    setSubmitted(false);
                                  }}
                                >
                                  <span className="ff-faculty-item-id">{f.empId}</span>
                                  <span className="ff-faculty-item-name">{f.name}</span>
                                  <span className="ff-faculty-item-desig">{f.designation}</span>
                                  {f.mobile && <span className="ff-faculty-item-mobile">📱 {f.mobile}</span>}
                                </div>
                              ))}
                              <div
                                className="ff-faculty-dropdown-item ff-faculty-other"
                                onMouseDown={() => {
                                  setEmpIdInput('__other__');
                                  setFacultySearch('Other…');
                                  setShowFacultyDropdown(false);
                                  setErrors({});
                                }}
                              >
                                <span className="ff-faculty-item-id">+</span>
                                <span className="ff-faculty-item-name">Enter manually (Other)</span>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {empIdInput === '__other__' && (
                    <div className="ff-other-group">
                      <input className="ff-other-input" placeholder="Employee ID *"
                        disabled={!formEnabled && !editMode && !isAdmin}
                        value={empOtherDetails.empId}
                        onChange={e => setEmpOtherDetails(p => ({ ...p, empId: e.target.value }))} />
                      <input className="ff-other-input" placeholder="Employee Name"
                        disabled={!formEnabled && !editMode && !isAdmin}
                        value={empOtherDetails.name}
                        onChange={e => setEmpOtherDetails(p => ({ ...p, name: e.target.value }))} />
                      <select className="ff-other-input"
                        disabled={!formEnabled && !editMode && !isAdmin}
                        value={empOtherDetails.designation}
                        onChange={e => setEmpOtherDetails(p => ({ ...p, designation: e.target.value }))}
                      >
                        <option value="">Select Designation</option>
                        {designations.map(d => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                  )}
                    {errors.empId && <span className="ff-err">{errors.empId}</span>}
                  </div>
                  <div className="ff-fg">
                    <label>Employee Name</label>
                    <input value={foundFaculty ? foundFaculty.name : ''} readOnly placeholder="Auto-filled" className="ff-readonly" />
                  </div>
                  <div className="ff-fg">
                    <label>Designation</label>
                    <input value={foundFaculty ? foundFaculty.designation : ''} readOnly placeholder="—" className="ff-readonly" />
                  </div>
                  <div className="ff-fg">
                    <label>Mobile</label>
                    <input value={foundFaculty ? foundFaculty.mobile : ''} readOnly placeholder="—" className="ff-readonly" />
                  </div>
                </div>
              </>
            )}
            {!isAdmin && errors.empId && (
              <div className="ff-banner ff-banner-disabled" style={{ marginBottom: 16 }}>⚠️ {errors.empId}</div>
            )}

            {/* ── Course Preferences ── */}
            <>
            <div className="ff-section-title" style={{ marginTop: '22px' }}>
              Course Preferences
              <span className="ff-section-hint"> — Select up to 5 courses (no duplicates)</span>
            </div>
            {errors.prefs && <div className="ff-err ff-err-block">{errors.prefs}</div>}

            <div className="ff-prefs-list">
              {prefs.map((p, i) => {
                const displayYearsOrder = YEARS_ORDER.length > 0 ? YEARS_ORDER : ['I', 'II', 'III', 'IV'];
                return (
                <div className="ff-pref-row" key={i}>
                  <div className="ff-pref-tag">Pref&nbsp;{i + 1}</div>
                  <select
                    value={p}
                    disabled={!formEnabled && !editMode && !isAdmin}
                    className="ff-pref-select"
                    onChange={e => {
                      const copy = [...prefs];
                      copy[i] = e.target.value;
                      setPrefs(copy);
                      setErrors({});
                    }}
                  >
                    <option value="">— Select a course —</option>
                    {PROGRAMS.map(prog => (
                      <React.Fragment key={prog}>
                        {displayYearsOrder.map(yr => {
                          const romanToNum = { 'I': '1', 'II': '2', 'III': '3', 'IV': '4' };
                          const numToRoman = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV' };
                          const yrCourses = courseList.filter(c => 
                            (c.program === prog || (!c.program && prog === PROGRAMS[0])) && 
                            (c.year === yr || romanToNum[c.year] === yr || numToRoman[c.year] === yr)
                          );
                          if (!yrCourses.length) return null;
                          return (
                            <optgroup key={`${prog}-${yr}`} label={`── ${prog} ${yr} Year ──`}>
                              {yrCourses.map(c => (
                                <option key={c.id} value={c.id} disabled={prefs.some((v, j) => j !== i && v === String(c.id))}>
                                  [{c.subjectCode}] {c.subjectName} ({c.shortName})
                                </option>
                              ))}
                            </optgroup>
                          );
                        })}
                      </React.Fragment>
                    ))}
                    <option value="__other__">Other…</option>
                  </select>
                  {p === '__other__' && (
                    <input
                      className="ff-other-input ff-other-pref"
                      placeholder="Type course name…"
                      disabled={!formEnabled && !editMode && !isAdmin}
                      value={prefsOther[i]}
                      onChange={e => {
                        const copy = [...prefsOther]; copy[i] = e.target.value; setPrefsOther(copy);
                      }}
                    />
                  )}
                  {p && p !== '__other__' && (
                    <div className="ff-pref-meta">
                      <span className="ff-pref-badge">{getCourse(+p)?.shortName}</span>
                      <span className="ff-pref-ltpc">{ltpcLabel(+p)}</span>
                    </div>
                  )}
                  {p && (
                    <button
                      className="ff-pref-clear"
                      disabled={!formEnabled && !editMode && !isAdmin}
                      onClick={() => {
                        const copy = [...prefs];
                        copy[i] = '';
                        setPrefs(copy);
                      }}
                      title="Clear"
                    >✕</button>
                  )}
                </div>
                );
              })}
            </div>

            {apiError && (
              <div className="ff-banner ff-banner-error" style={{ marginTop: 12 }}>
                ⚠️ {apiError}
              </div>
            )}
            <div className="ff-form-footer">
              <button
                className="ff-btn ff-btn-ghost"
                disabled={saving || (!formEnabled && !editMode && !isAdmin)}
                onClick={() => {
                  setPrefs(['', '', '', '', '']);
                  if (!editMode) setEmpIdInput(initialEmpId);
                  setErrors({});
                  setSubmitted(false);
                  setApiError('');
                  if (editMode) cancelEdit();
                }}
              >
                {editMode ? 'Cancel Edit' : 'Reset'}
              </button>
              <button
                className={`ff-btn ${editMode ? 'ff-btn-update' : 'ff-btn-submit'}`}
                disabled={saving || (!formEnabled && !editMode && !isAdmin)}
                onClick={handleSubmit}
              >
                {saving ? '⏳ Saving…' : editMode ? '💾 Update Preferences' : 'Submit Preferences'}
              </button>
            </div>
            </>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════
          TAB 2 — SUBMISSIONS (Admin View)
      ═══════════════════════════════════════════ */}
      {activeTab === 'submissions' && (
        <div className="ff-sub-panel">
          <div className="ff-sub-topbar">
            <span className="ff-sub-count">
              {submissionFilter === 'submitted' && `${submissions.length} submission${submissions.length !== 1 ? 's' : ''}`}
              {submissionFilter === 'notsubmitted' && `${notSubmittedFaculty.length} faculty not submitted`}
              {submissionFilter === 'all' && `${submissions.length} submitted + ${notSubmittedFaculty.length} not submitted`}
            </span>
            <div className="ff-search-wrap">
              <svg className="ff-search-icon" xmlns="http://www.w3.org/2000/svg" width="13" height="13"
                viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
              <input
                className="ff-search"
                placeholder="Search by ID or name…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              {search && <button className="ff-search-clear" onClick={() => setSearch('')}>✕</button>}
            </div>
            <div className="ff-export-actions">
              {exportError && <span className="ff-export-error">⚠️ {exportError}</span>}
              <button
                className="ff-export-btn ff-export-csv"
                onClick={() => handleExport('csv')}
                disabled={exportLoading || (submissions.length === 0 && notSubmittedFaculty.length === 0)}
                title="Export all faculty submission details as CSV"
              >
                {exportLoading ? '⏳' : '📊'} CSV
              </button>
              <button
                className="ff-export-btn ff-export-excel"
                onClick={() => handleExport('excel')}
                disabled={exportLoading || (submissions.length === 0 && notSubmittedFaculty.length === 0)}
                title="Export Submitted and Not-Submitted faculty as Excel workbook (2 sheets)"
              >
                {exportLoading ? '⏳' : '📈'} Excel
              </button>
            </div>
          </div>

          {/* ── Filter buttons ── */}
          <div className="ff-filter-buttons">
            <button
              className={`ff-filter-btn${submissionFilter === 'all' ? ' ff-filter-active' : ''}`}
              onClick={() => {
                setSubmissionFilter('all');
                setSearch('');
              }}
            >
              All ({submissions.length + notSubmittedFaculty.length})
            </button>
            <button
              className={`ff-filter-btn${submissionFilter === 'submitted' ? ' ff-filter-active' : ''}`}
              onClick={() => {
                setSubmissionFilter('submitted');
                setSearch('');
              }}
            >
              ✅ Submitted ({submissions.length})
            </button>
            <button
              className={`ff-filter-btn${submissionFilter === 'notsubmitted' ? ' ff-filter-active' : ''}`}
              onClick={() => {
                setSubmissionFilter('notsubmitted');
                setSearch('');
              }}
            >
              ⏳ Not Submitted ({notSubmittedFaculty.length})
            </button>
            <button
              className="ff-filter-btn ff-filter-btn-analysis"
              onClick={() => setActiveTab('analysis')}
              title="Analyse faculty course preference choices"
            >
              📊 Preference Analysis
            </button>
          </div>

          {filteredSubs.length === 0 ? (
            <div className="ff-empty-state">
              <div className="ff-empty-icon">📋</div>
              <div className="ff-empty-title">
                {submissionFilter === 'notsubmitted' && notSubmittedFaculty.length === 0 
                  ? '✅ All faculty have submitted!' 
                  : submissions.length === 0 && submissionFilter !== 'notsubmitted'
                  ? 'No submissions yet' 
                  : 'No matching records'}
              </div>
              <div className="ff-empty-sub">
                {submissions.length === 0
                  ? 'Faculty can submit preferences when the form is enabled.'
                  : 'Try clearing the search filter.'}
              </div>
            </div>
          ) : isMobile ? (
            <div className="nm-card-list">
              {filteredSubs.map((s) => (
                <div
                  key={s.id}
                  className="nm-card"
                  onClick={() => setExpandRow(expandRow === s.id ? null : s.id)}
                >
                  <div className="nm-card-head">
                    <div className="nm-card-title-wrap">
                      <h4 className="nm-card-title">{s.empName || s.name}</h4>
                      <div className="nm-card-sub">
                        <span className="nm-badge nm-badge-indigo">{s.empId}</span>
                        <span>{s.designation}</span>
                      </div>
                    </div>
                    <span className={`nm-badge ${submissionFilter === 'notsubmitted' ? 'nm-badge-amber' : 'nm-badge-green'}`}>
                      {submissionFilter === 'notsubmitted' ? 'Pending' : 'Submitted'}
                    </span>
                  </div>

                  {submissionFilter === 'notsubmitted' ? (
                    <div className="nm-card-actions">
                      <button
                        type="button"
                        className="nm-action-btn nm-action-primary"
                        onClick={(e) => {
                          e.stopPropagation();
                          startNewSubmission(s.empId);
                        }}
                      >
                        ➕ Create Submission
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="nm-card-meta-row">
                        {(s.prefs || []).slice(0, 5).map((cid, pi) => {
                          const c = getCourse(cid);
                          return c ? (
                            <span key={pi} className="nm-badge nm-badge-slate">
                              P{pi + 1}: {c.shortName || c.subjectCode}
                            </span>
                          ) : null;
                        })}
                      </div>
                      {expandRow === s.id && s.prefs && (
                        <div className="ff-detail-prefs" style={{ marginTop: 4 }}>
                          {s.prefs.map((cid, pi) => {
                            const c = getCourse(cid);
                            return c ? (
                              <div key={pi} className="ff-detail-pref-item">
                                <span className="ff-detail-pnum">Pref {pi + 1}</span>
                                <span className="ff-detail-code">{c.subjectCode}</span>
                                <span className="ff-detail-sname">{c.subjectName}</span>
                              </div>
                            ) : null;
                          })}
                        </div>
                      )}
                      <div className="nm-card-actions">
                        <button
                          type="button"
                          className="nm-action-btn nm-action-edit"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandRow(expandRow === s.id ? null : s.id);
                          }}
                        >
                          {expandRow === s.id ? 'Hide Details' : 'View Preferences'}
                        </button>
                        <button
                          type="button"
                          className="nm-action-btn nm-action-delete"
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (!window.confirm('Delete this submission?')) return;
                            try {
                              const res = await fetch(`${API}/deva/submissions/${s.id}?semester=${selectedSemester}&academicYear=${selectedAcademicYear}`, {
                                method: 'DELETE', headers: authHeaders(),
                              });
                              const data = await res.json();
                              if (res.ok) onDeleteSubmission(s.id);
                              else showToast({ type: 'error', message: data.message || 'Delete failed.' });
                            } catch (err) { showToast({ type: 'error', message: 'Failed to delete submission' }); }
                          }}
                        >
                          ✕ Remove
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="ff-table-wrap">
              <table className="ff-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Emp ID</th>
                    <th>Name</th>
                    <th>Designation</th>
                    <th>Pref 1</th>
                    <th>Pref 2</th>
                    <th>Pref 3</th>
                    <th>Pref 4</th>
                    <th>Pref 5</th>
                    <th>Submitted At</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSubs.map((s, i) => (
                    <React.Fragment key={s.id}>
                      <tr
                        className={`${i % 2 === 0 ? 'ff-tr-even' : 'ff-tr-odd'}${expandRow === s.id ? ' ff-tr-expanded' : ''}`}
                        onClick={() => setExpandRow(expandRow === s.id ? null : s.id)}
                        style={{ cursor: 'pointer' }}
                      >
                        <td className="ff-td-sl">{i + 1}</td>
                        <td className="ff-td-empid">{s.empId}</td>
                        <td className="ff-td-name">{s.empName || s.name}</td>
                        <td className="ff-td-desig">{s.designation}</td>
                        {submissionFilter === 'notsubmitted' ? (
                          // Not-submitted faculty: show empty cells + status
                          <>
                            {[0, 1, 2, 3, 4].map(pi => (
                              <td key={pi} className="ff-td-pref">
                                <span className="ff-chip-empty">—</span>
                              </td>
                            ))}
                            
                              <td className="ff-td-time" style={{ color: '#f97316', fontWeight: '600' }}>Not Submitted</td>
                              <td className="ff-td-actions">
                                <button
                                  className="ff-action-edit"
                                  style={{ color: '#0284c7', background: 'transparent', border: 'none', cursor: 'pointer', fontWeight: '500' }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    startNewSubmission(s.empId);
                                  }}
                                >➕ Create</button>
                              </td>
                            </>

                        ) : (
                          // Submitted faculty: show preferences
                          <>
                            {[0, 1, 2, 3, 4].map(pi => (
                              <td key={pi} className="ff-td-pref">
                                {s.prefs && s.prefs[pi] ? (
                                  <span className="ff-chip">{getCourse(s.prefs[pi])?.shortName || '—'}</span>
                                ) : <span className="ff-chip-empty">—</span>}
                              </td>
                            ))}
                            <td className="ff-td-time">{s.submittedAt}</td>
                            <td>
                              <button
                                className="ff-action-del"
                                onClick={async e => {
                                  e.stopPropagation();
                                  if (!window.confirm('Delete this submission?')) return;
                                  try {
                                    const res = await fetch(`${API}/deva/submissions/${s.id}?semester=${selectedSemester}&academicYear=${selectedAcademicYear}`, {
                                      method: 'DELETE', headers: authHeaders(),
                                    });
                                    const data = await res.json();
                                    if (res.ok) onDeleteSubmission(s.id);
                                    else showToast({ type: 'error', message: data.message || 'Delete failed.' });
                                  } catch (err) { showToast({ type: 'error', message: 'Failed to delete submission' }); }
                                }}
                              >✕ Remove</button>
                            </td>
                          </>
                        )}
                      </tr>
                      {expandRow === s.id && submissionFilter !== 'notsubmitted' && s.prefs && (
                        <tr className="ff-tr-detail">
                          <td colSpan={11}>
                            <div className="ff-detail-block">
                              <strong>Full Preferences:</strong>
                              <div className="ff-detail-prefs">
                                {s.prefs.map((cid, pi) => {
                                  const c = getCourse(cid);
                                  return c ? (
                                    <div key={pi} className="ff-detail-pref-item">
                                      <span className="ff-detail-pnum">Pref {pi + 1}</span>
                                      <span className="ff-detail-code">{c.subjectCode}</span>
                                      <span className="ff-detail-sname">{c.subjectName}</span>
                                      <span className="ff-detail-ltpc">L:{c.L} T:{c.T} P:{c.P} C:{c.C}</span>
                                    </div>
                                  ) : null;
                                })}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                      {expandRow === s.id && submissionFilter === 'notsubmitted' && (
                        <tr className="ff-tr-detail">
                          <td colSpan={11}>
                            <div className="ff-detail-block" style={{ color: '#666' }}>
                              <strong>Faculty Details:</strong>
                              <div className="ff-detail-faculty" style={{ marginTop: '10px', padding: '10px', background: '#fef3c7', borderRadius: '4px' }}>
                                <div><strong>ID:</strong> {s.empId}</div>
                                <div><strong>Name:</strong> {s.name}</div>
                                <div><strong>Designation:</strong> {s.designation}</div>
                                <div><strong>Department:</strong> {s.department || 'N/A'}</div>
                                <div><strong>Mobile:</strong> {s.mobile || 'N/A'}</div>
                                <div><strong>Email:</strong> {s.email || 'N/A'}</div>
                                <p style={{ marginTop: '10px', color: '#d97706', fontWeight: '600' }}>⏳ This faculty member has not submitted their course preferences yet.</p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ═══════════════════════════════════════════
          TAB 3 — PREFERENCE ANALYSIS (Admin View)
      ═══════════════════════════════════════════ */}
      {activeTab === 'analysis' && (
        <div className="ff-analysis-panel">
          {/* Topbar */}
          <div className="ff-analysis-topbar">
            <div className="ff-analysis-topbar-left">
              <h3 className="ff-analysis-title">📊 Faculty Course Preference Analysis</h3>
              <span className="ff-analysis-period-pill">
                {selectedAcademicYear} • {selectedSemester} Semester
              </span>
              <span className="ff-analysis-stat-pill">
                {analysisData?.summary?.totalFacultySubmitted ?? 0} Submitted Faculty
              </span>
            </div>
            <div className="ff-export-actions">
              <button
                className="ff-export-btn"
                onClick={fetchPreferenceAnalysis}
                disabled={analysisLoading}
                title="Refresh Preference Analysis"
              >
                {analysisLoading ? '⏳ Refreshing…' : '🔄 Refresh'}
              </button>
              <button
                className="ff-export-btn ff-export-csv"
                onClick={() => handleAnalysisExport('csv')}
                disabled={analysisExportLoading || !analysisData?.faculty?.length}
                title="Export filtered preference analysis as CSV"
              >
                {analysisExportLoading ? '⏳' : '📊'} CSV
              </button>
              <button
                className="ff-export-btn ff-export-excel"
                onClick={() => handleAnalysisExport('excel')}
                disabled={analysisExportLoading || !analysisData?.faculty?.length}
                title="Export filtered preference analysis as Excel"
              >
                {analysisExportLoading ? '⏳' : '📈'} Excel
              </button>
            </div>
          </div>

          {analysisError && (
            <div className="ff-banner ff-banner-error" style={{ marginBottom: '16px' }}>
              <span>⚠️ {analysisError}</span>
              <button className="ff-error-retry" onClick={fetchPreferenceAnalysis}>Retry</button>
            </div>
          )}

          {/* Dynamic Filter Controls Card */}
          <div className="ff-analysis-controls-card">
            <div className="ff-analysis-filter-grid">
              {/* 1. Courses Available */}
              <div className="ff-analysis-filter-group">
                <label className="ff-analysis-filter-label">
                  <span className="ff-label-icon">📚</span>
                  <strong>Courses Available</strong>
                  <span className="ff-filter-sublabel">({analysisData?.courses?.length || 0} active in period)</span>
                </label>
                <select
                  className="ff-analysis-select"
                  value={analysisCourseId}
                  onChange={(e) => setAnalysisCourseId(e.target.value)}
                >
                  <option value="all">-- All Available Courses ({analysisData?.courses?.length || 0}) --</option>
                  {(analysisData?.courses || []).map((c) => (
                    <option key={c.courseId} value={c.courseId}>
                      {c.subjectCode} — {c.subjectName} ({c.program || 'B.Tech'}{c.year ? ` • Year ${toRoman(c.year)}` : ''}) — [{c.counts?.total || 0} faculty]
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Preference Level Selection */}
              <div className="ff-analysis-filter-group">
                <label className="ff-analysis-filter-label">
                  <span className="ff-label-icon">🎯</span>
                  <strong>Preference Level</strong>
                  <span className="ff-filter-sublabel">(Preference 1 to 5)</span>
                </label>
                <div className="ff-pref-btn-group">
                  <button
                    className={`ff-pref-btn${analysisPrefLevel === 'all' ? ' ff-pref-btn-active' : ''}`}
                    onClick={() => setAnalysisPrefLevel('all')}
                  >
                    All Prefs ({analysisData?.summary?.counts?.total ?? 0})
                  </button>
                  {[1, 2, 3, 4, 5].map((lvl) => {
                    const count = analysisData?.summary?.counts?.[`pref${lvl}`] ?? 0;
                    return (
                      <button
                        key={lvl}
                        className={`ff-pref-btn ff-pref-btn-p${lvl}${analysisPrefLevel === String(lvl) ? ' ff-pref-btn-active' : ''}`}
                        onClick={() => setAnalysisPrefLevel(String(lvl))}
                      >
                        Pref {lvl} ({count})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Search Bar */}
              <div className="ff-analysis-filter-group ff-analysis-search-group">
                <label className="ff-analysis-filter-label">
                  <span className="ff-label-icon">🔍</span>
                  <strong>Search Faculty / Course</strong>
                </label>
                <div className="ff-search-wrap" style={{ maxWidth: '100%' }}>
                  <svg className="ff-search-icon" xmlns="http://www.w3.org/2000/svg" width="13" height="13"
                    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                    strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                  </svg>
                  <input
                    className="ff-search"
                    placeholder="Search by ID, faculty name, designation, code…"
                    value={analysisSearch}
                    onChange={(e) => setAnalysisSearch(e.target.value)}
                  />
                  {analysisSearch && <button className="ff-search-clear" onClick={() => setAnalysisSearch('')}>✕</button>}
                </div>
              </div>
            </div>

            {/* Active filters bar */}
            {(analysisCourseId !== 'all' || analysisPrefLevel !== 'all' || analysisSearch.trim()) && (
              <div className="ff-analysis-active-filters-row">
                <span className="ff-active-filters-title">Active Filters:</span>
                {analysisCourseId !== 'all' && (
                  <span className="ff-active-filter-tag">
                    Course: {analysisData?.summary?.selectedCourse?.subjectCode || analysisCourseId}
                    <button onClick={() => setAnalysisCourseId('all')}>✕</button>
                  </span>
                )}
                {analysisPrefLevel !== 'all' && (
                  <span className="ff-active-filter-tag">
                    Preference {analysisPrefLevel}
                    <button onClick={() => setAnalysisPrefLevel('all')}>✕</button>
                  </span>
                )}
                {analysisSearch.trim() && (
                  <span className="ff-active-filter-tag">
                    Search: "{analysisSearch.trim()}"
                    <button onClick={() => setAnalysisSearch('')}>✕</button>
                  </span>
                )}
                <button
                  className="ff-clear-all-btn"
                  onClick={() => {
                    setAnalysisCourseId('all');
                    setAnalysisPrefLevel('all');
                    setAnalysisSearch('');
                  }}
                >
                  Clear All Filters
                </button>
              </div>
            )}
          </div>

          {/* Interactive Preference Breakdown Metric Cards */}
          <div className="ff-pref-cards-grid">
            {[1, 2, 3, 4, 5].map((lvl) => {
              const count = analysisData?.summary?.counts?.[`pref${lvl}`] ?? 0;
              const isSelected = analysisPrefLevel === String(lvl);
              const suffixes = ['1st Choice', '2nd Choice', '3rd Choice', '4th Choice', '5th Choice'];
              return (
                <div
                  key={lvl}
                  className={`ff-pref-card ff-pref-card-p${lvl}${isSelected ? ' ff-pref-card-active' : ''}`}
                  onClick={() => setAnalysisPrefLevel(isSelected ? 'all' : String(lvl))}
                  title={`Click to filter faculty by Preference ${lvl}`}
                >
                  <div className="ff-pref-card-badge">Preference {lvl}</div>
                  <div className="ff-pref-card-val">{count}</div>
                  <div className="ff-pref-card-lbl">Faculty Members</div>
                  <div className="ff-pref-card-sub">
                    {analysisCourseId !== 'all'
                      ? `Selected as ${suffixes[lvl - 1]}`
                      : `Priority ${lvl} across courses`}
                  </div>
                </div>
              );
            })}
            <div
              className={`ff-pref-card ff-pref-card-total${analysisPrefLevel === 'all' ? ' ff-pref-card-active' : ''}`}
              onClick={() => setAnalysisPrefLevel('all')}
              title="Click to view all preferences"
            >
              <div className="ff-pref-card-badge">Total Selections</div>
              <div className="ff-pref-card-val">{analysisData?.summary?.counts?.total ?? 0}</div>
              <div className="ff-pref-card-lbl">Total Preferences</div>
              <div className="ff-pref-card-sub">
                {analysisCourseId !== 'all'
                  ? 'All preferences for selected course'
                  : 'Across all courses & levels'}
              </div>
            </div>
          </div>

          {/* Matching Faculty Table */}
          <div className="ff-analysis-table-section">
            <div className="ff-analysis-table-header">
              <div className="ff-table-header-left">
                <h4 className="ff-table-header-title">
                  Matching Faculty Members ({analysisData?.faculty?.length || 0})
                </h4>
                <p className="ff-table-header-subtitle">
                  {analysisCourseId !== 'all' && analysisData?.summary?.selectedCourse
                    ? `Showing faculty who selected [${analysisData.summary.selectedCourse.subjectCode}] ${analysisData.summary.selectedCourse.subjectName}`
                    : 'Showing faculty who submitted course preferences'}
                  {analysisPrefLevel !== 'all' ? ` as Preference ${analysisPrefLevel}` : ' across all preference levels'}
                  .
                </p>
              </div>
            </div>

            {analysisLoading ? (
              <div className="ff-empty-state" style={{ padding: '60px 20px' }}>
                <div className="ff-empty-icon">⏳</div>
                <div className="ff-empty-title">Loading preference analysis…</div>
                <div className="ff-empty-sub">Fetching real-time preference records from database.</div>
              </div>
            ) : (!analysisData?.faculty || analysisData.faculty.length === 0) ? (
              <div className="ff-empty-state">
                <div className="ff-empty-icon">📋</div>
                <div className="ff-empty-title">No matching faculty preferences found</div>
                <div className="ff-empty-sub">
                  {analysisCourseId !== 'all' && analysisPrefLevel !== 'all'
                    ? `No faculty member selected this course as Preference ${analysisPrefLevel}. Try selecting another preference level or 'All Prefs'.`
                    : 'No faculty preference records match the current filter criteria.'}
                </div>
                {(analysisCourseId !== 'all' || analysisPrefLevel !== 'all' || analysisSearch.trim()) && (
                  <button
                    className="ff-empty-action-btn"
                    onClick={() => {
                      setAnalysisCourseId('all');
                      setAnalysisPrefLevel('all');
                      setAnalysisSearch('');
                    }}
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            ) : isMobile ? (
              <div className="nm-card-list">
                {analysisData.faculty.map((f) => (
                  <div key={`${f.empId}_${f.courseId}_${f.preferenceLevel}`} className="nm-card">
                    <div className="nm-card-head">
                      <div className="nm-card-title-wrap">
                        <h4 className="nm-card-title">{f.empName}</h4>
                        <div className="nm-card-sub">
                          <span className="nm-badge nm-badge-indigo">{f.empId}</span>
                          <span>{f.designation}</span>
                        </div>
                      </div>
                      <span className={`ff-pref-level-pill ff-pref-pill-${f.preferenceLevel}`}>
                        Pref {f.preferenceLevel}
                      </span>
                    </div>
                    <div className="nm-card-meta-row">
                      <span><strong>[{f.subjectCode}]</strong> {f.subjectName}</span>
                    </div>
                    <div className="nm-card-sub">
                      <span className="nm-badge nm-badge-slate">{f.department || 'CSE'}</span>
                      {f.program && <span className="nm-badge nm-badge-slate">{f.program}{f.year ? ` · Yr ${toRoman(f.year)}` : ''}</span>}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="ff-table-wrap">
                <table className="ff-table">
                  <thead>
                    <tr>
                      <th style={{ width: '45px', textAlign: 'center' }}>#</th>
                      <th style={{ width: '110px' }}>Employee ID</th>
                      <th>Faculty Name</th>
                      <th>Designation</th>
                      <th>Department</th>
                      <th>Selected Course</th>
                      <th style={{ textAlign: 'center', width: '135px' }}>Preference Level</th>
                      <th style={{ width: '160px' }}>Submitted At</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysisData.faculty.map((f, i) => (
                      <tr key={`${f.empId}_${f.courseId}_${f.preferenceLevel}`} className={i % 2 === 0 ? 'ff-tr-even' : 'ff-tr-odd'}>
                        <td className="ff-td-sl">{i + 1}</td>
                        <td className="ff-td-empid">{f.empId}</td>
                        <td className="ff-td-name" style={{ fontWeight: 600 }}>{f.empName}</td>
                        <td className="ff-td-desig">{f.designation}</td>
                        <td>
                          <span className="ff-dept-pill">{f.department || 'CSE'}</span>
                        </td>
                        <td>
                          <div className="ff-course-cell">
                            <span className="ff-chip ff-chip-code">{f.subjectCode}</span>
                            <span className="ff-course-name-text">{f.subjectName}</span>
                            {f.program && (
                              <span className="ff-prog-subtag">{f.program}{f.year ? ` • Yr ${toRoman(f.year)}` : ''}</span>
                            )}
                          </div>
                        </td>
                        <td className="ff-td-pref">
                          <span className={`ff-pref-level-pill ff-pref-pill-${f.preferenceLevel}`}>
                            ⭐ Preference {f.preferenceLevel}
                          </span>
                        </td>
                        <td className="ff-td-time">
                          {f.submittedAt ? new Date(f.submittedAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit'
                          }) : 'N/A'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default FacultyFormPage;

