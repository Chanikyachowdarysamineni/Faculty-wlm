import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { useAcademicPeriod } from './AcademicPeriodContext';
import API from './config';
import { fetchAllPages, authJsonHeaders } from './utils/apiFetchAll';
import { useSharedData } from './DataContext';
import { useAuth } from './AuthContext';
import DesignationManagementModal from './components/DesignationManagementModal';
import FacultyScrollController from './components/FacultyScrollController';

import { exportAsCSV, exportAsExcel, downloadBlob } from './utils/exportUtils';
import { getDefaultCapacity } from './utils/designationUtils';
import { useApiForm } from './utils/useApiForm';
import { useToast } from './Toast';
import { MESSAGES, formatApiError } from './utils/messages';
import { ErrorMessage, FormGroup } from './components/FormElements';
import { useMobileExperience } from './utils/mobileApp';
import './FacultyPage.css';

const EMPTY_FORM = { empId: '', name: '', designation: '', mobile: '', email: '', capacity: '', joiningDate: '', relievingDate: '' };

const FacultyPage = ({ isAdmin: propIsAdmin }) => {
  const isMobile = useMobileExperience();
  const { currentUser } = useAuth();
  const isAdmin = propIsAdmin !== undefined
    ? Boolean(propIsAdmin)
    : (currentUser?.role === 'admin' || currentUser?.role === 'Admin' || currentUser?.canAccessAdmin === true);
  const { selectedAcademicYearId, selectedSemester, selectedAcademicYear } = useAcademicPeriod();

  const { faculty: contextFaculty, setFaculty, designations: contextDesignations, setDesignations } = useSharedData();

  const [designations, setLocalDesignations] = useState([]);
  // Local state

  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [showDesignationModal, setShowDesignationModal] = useState(false);
  const [editTarget, setEditTarget] = useState(null); // null = add, obj = edit
  const { showToast } = useToast();

  const { values: form, errors, isSubmitting, handleChange, handleSubmit, resetForm, registerField } = useApiForm({
    initialValues: EMPTY_FORM,
    showToast,
    validate: (values) => {
      const vErrs = {};
      if (values.joiningDate && values.relievingDate) {
        if (new Date(values.relievingDate) < new Date(values.joiningDate)) {
          vErrs.relievingDate = 'Relieving date cannot be earlier than joining date.';
        }
      }
      return vErrs;
    },
    onSubmit: async (values) => {
      const payload = {
        ...values,
        semester: selectedSemester,
        academicYear: selectedAcademicYear,
      };
      if (payload.capacity === '' || payload.capacity === undefined || payload.capacity === null) {
        payload.capacity = getDefaultCapacity(payload.designation.trim());
      }
      return fetch(
        editTarget ? `${API}/deva/faculty/${encodeURIComponent(editTarget.empId)}` : `${API}/deva/faculty`,
        {
          method: editTarget ? 'PUT' : 'POST',
          headers: authHeaders(),
          body: JSON.stringify(payload)
        }
      );
    },
    onSuccess: (data, res) => {
      refetchFaculty();
      window.dispatchEvent(new CustomEvent('wlm:workloads_reload'));
      window.dispatchEvent(new CustomEvent('wlm:allocations_reload'));
      showToast(editTarget ? 'Faculty updated successfully.' : 'Faculty added successfully.');
      setShowModal(false);
      resetForm(EMPTY_FORM);
      setEditTarget(null);
    }
  });
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [isDragMode, setIsDragMode] = useState(false);
  const [dragOverIdx, setDragOverIdx] = useState(null);
  const dragSrcIdx = useRef(null);
  const [syncing, setSyncing] = useState(false);
  const [restoreMode, setRestoreMode] = useState(false);
  const [deletedList, setDeletedList] = useState([]);
  const fileInputRef = useRef(null);

  // Helper: Deduplicate faculty records by empId, keeping most recent
  const deduplicateList = useCallback((data) => {
    if (!Array.isArray(data) || data.length === 0) return [];
    const seen = new Map();
    data.forEach(f => {
      const key = String(f.empId).trim();
      if (!seen.has(key) || (f.updatedAt && (!seen.get(key).updatedAt || new Date(f.updatedAt) > new Date(seen.get(key).updatedAt)))) {
        seen.set(key, f);
      }
    });
    return Array.from(seen.values());
  }, []);

  // Helper: Build auth headers
  const authHeaders = useCallback(() => ({
    ...authJsonHeaders()
  }), []);

  // Helper: Refetch fresh faculty data from server
  const refetchFaculty = useCallback(async () => {
    try {
      setSyncing(true);
      const response = await fetchAllPages('/deva/faculty', { semester: selectedSemester, academicYear: selectedAcademicYear }, { headers: authHeaders() });
      if (response?.success && Array.isArray(response.data)) {
        const deduplicated = deduplicateList(response.data);
        setList(deduplicated);
        setFaculty(deduplicated);

      } else {
        console.warn('[FacultyPage] Refetch returned invalid data:', response);
      }
    } catch (err) {
      console.error('[FacultyPage] Error refetching faculty data:', err);
    } finally {
      setSyncing(false);
    }
  }, [authHeaders, deduplicateList, setFaculty, selectedSemester, selectedAcademicYear]);

  // Sync shared context data to local state and deduplicate, or fetch from server
  useEffect(() => {
    if (contextFaculty && contextFaculty.length > 0) {
      const deduplicated = deduplicateList(contextFaculty);
      setList(deduplicated);
      setLoading(false);
    } else {
      refetchFaculty();
    }
  }, [contextFaculty, deduplicateList, refetchFaculty, selectedSemester, selectedAcademicYear]);

  // Real-time synchronization
  useEffect(() => {
    const handleReload = () => {
      refetchFaculty();
    };
    window.addEventListener('wlm:faculty_reload', handleReload);
    return () => {
      window.removeEventListener('wlm:faculty_reload', handleReload);
    };
  }, [refetchFaculty]);

  // Fetch designations and sync on modal/tab updates
  const fetchDesignationsList = useCallback(async () => {
    try {
      const res = await fetch(`${API}/deva/designations`, { headers: authHeaders() });
      const data = await res.json();
      if (data.success && Array.isArray(data.data)) {
        setLocalDesignations(data.data);
        setDesignations(data.data);
      }
    } catch (err) {
      console.error('Failed to fetch designations', err);
    }
  }, [authHeaders, setDesignations]);

  useEffect(() => {
    if (contextDesignations && contextDesignations.length > 0) {
      setLocalDesignations(contextDesignations);
    } else {
      fetchDesignationsList();
    }
    const handleDesigReload = () => {
      fetchDesignationsList();
      refetchFaculty();
    };
    window.addEventListener('wlm:designations_reload', handleDesigReload);
    return () => window.removeEventListener('wlm:designations_reload', handleDesigReload);
  }, [contextDesignations, fetchDesignationsList, refetchFaculty]);

  // ── Drag-and-drop reorder ──────────────────────────────
  const handleDragStart = (e, idx) => {
    dragSrcIdx.current = idx;
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e, idx) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragSrcIdx.current !== idx) setDragOverIdx(idx);
  };

  const handleDrop = async (e, idx) => {
    e.preventDefault();
    const src = dragSrcIdx.current;
    if (src === null || src === idx) { setDragOverIdx(null); return; }
    const prevList = list;
    const updated = [...list];
    const [moved] = updated.splice(src, 1);
    updated.splice(idx, 0, moved);
    const reordered = updated.map((f, i) => ({ ...f, slNo: i + 1 }));
    setList(reordered);
    setFaculty(reordered);
    setDragOverIdx(null);
    dragSrcIdx.current = null;

    try {
      const updates = reordered.map(f => ({ empId: f.empId, slNo: f.slNo }));
      const response = await fetch(`${API}/deva/faculty/bulk-update`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ updates })
      });
      if (!response.ok) throw new Error('Bulk update failed');
      showToast('Order saved successfully.');
    } catch {
      setList(prevList);
      setFaculty(prevList);
      showToast.error('Could not save order to server. Changes reverted.');
    }
  };

  const autoSortByDesignation = async () => {
    if (!window.confirm("This will overwrite the current manual ordering. Proceed?")) return;
    const prevList = list;
    const getRank = (desig) => {
      if (!desig) return 999;
      const cleanDesig = String(desig).trim();
      const exactIndex = designations.indexOf(cleanDesig);
      if (exactIndex !== -1) return exactIndex;
      const partialIndex = designations.findIndex(d => cleanDesig.toLowerCase().includes(d.toLowerCase()) || d.toLowerCase().includes(cleanDesig.toLowerCase()));
      return partialIndex !== -1 ? partialIndex : 999;
    };

    const sorted = [...list].sort((a, b) => getRank(a.designation) - getRank(b.designation));
    const reordered = sorted.map((f, i) => ({ ...f, slNo: i + 1 }));
    setList(reordered);
    setFaculty(reordered);

    setSyncing(true);
    try {
      const updates = reordered.map(f => ({ empId: f.empId, slNo: f.slNo }));
      const response = await fetch(`${API}/deva/faculty/bulk-update`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ updates })
      });
      if (!response.ok) throw new Error('Bulk update failed');
      showToast('✅ List reordered by designation!');
    } catch (err) {
      console.error('Sort error:', err);
      setList(prevList);
      setFaculty(prevList);
      showToast.error('Failed to save new order. Changes reverted.');
    } finally {
      setSyncing(false);
    }
  };

  const handleDragEnd = () => {
    setDragOverIdx(null);
    dragSrcIdx.current = null;
  };

  const toggleDragMode = () => {
    setIsDragMode(prev => {
      if (!prev) {
        setSearch('');
        setRestoreMode(false);
      }
      return !prev;
    });
    setDragOverIdx(null);
  };

  // ── Search & Advanced Filters ────────────────────────
  const mergedList = useMemo(() => {
    return list;
  }, [list]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return mergedList;

    // Check for advanced filter syntax (e.g., "dept:cse", "l:4", "status:overloaded")
    const filters = q.split(' ').reduce((acc, term) => {
      const parts = term.split(':');
      if (parts.length === 2 && parts[1]) {
        acc.push({ key: parts[0], val: parts[1] });
      } else {
        acc.push({ key: 'any', val: term });
      }
      return acc;
    }, []);

    return mergedList.filter(f => {
      let matches = true;
      for (const filter of filters) {
        const { key, val } = filter;
        if (key === 'dept' || key === 'department') {
          matches = matches && f.department?.toLowerCase().includes(val);
        } else if (key === 'l' || key === 'lecture') {
          matches = matches && Number(f.lectureHours) === Number(val);
        } else if (key === 't' || key === 'tutorial') {
          matches = matches && Number(f.tutorialHours) === Number(val);
        } else if (key === 'p' || key === 'practical') {
          matches = matches && Number(f.practicalHours) === Number(val);
        } else if (key === 'alloc' || key === 'allocated') {
          matches = matches && Number(f.allocated ?? f.allocatedHours ?? 0) === Number(val);
        } else if (key === 'rem' || key === 'remaining') {
          matches = matches && Number(f.remaining ?? f.remainingHours ?? 0) === Number(val);
        } else if (key === 'status') {
          if (val === 'available') {
            matches = matches && f.status !== 'Overloaded' && f.status !== 'Red';
          } else if (val === 'overloaded') {
            matches = matches && (f.status === 'Overloaded' || Number(f.workloadPercentage ?? f.utilizationPercentage ?? 0) > 100);
          } else {
            matches = matches && f.status?.toLowerCase().includes(val);
          }
        } else {
          // 'any' text match
          const textMatch =
            f.name?.toLowerCase().includes(val) ||
            f.empId?.toLowerCase().includes(val) ||
            f.department?.toLowerCase().includes(val) ||
            f.designation?.toLowerCase().includes(val) ||
            f.status?.toLowerCase().includes(val) ||
            (val === 'available' && f.status !== 'Overloaded' && f.status !== 'Red') ||
            (val === 'overloaded' && (f.status === 'Overloaded' || Number(f.workloadPercentage ?? f.utilizationPercentage ?? 0) > 100)) ||
            (val === 'lecture' && f.lectureHours > 0) ||
            (val === 'tutorial' && f.tutorialHours > 0) ||
            (val === 'practical' && f.practicalHours > 0);
          matches = matches && textMatch;
        }
      }
      return matches;
    });
  }, [list, search]);

  // ── Display List & Scroll Reference ───────────────────
  const displayList = useMemo(() => {
    return restoreMode ? deletedList : (isDragMode ? mergedList : filtered);
  }, [restoreMode, deletedList, isDragMode, mergedList, filtered]);

  const tableWrapRef = useRef(null);

  // ── Toast helper ───────────────────────────────────────
  // ── Toast helper (Moved to top) ──


  const fetchDeleted = async () => {
    try {
      setSyncing(true);
      const res = await fetch(`${API}/deva/faculty/deleted`, { headers: authHeaders() });
      const data = await res.json();
      if (data.success) {
        setDeletedList(data.data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSyncing(false);
    }
  };

  const toggleRestoreMode = () => {
    const newMode = !restoreMode;
    setRestoreMode(newMode);
    if (newMode) {
      setIsDragMode(false);
      fetchDeleted();
    }
  };

  const handleRestore = async (empId) => {
    if (!window.confirm('Restore this faculty member?')) return;
    try {
      setSyncing(true);
      const res = await fetch(`${API}/deva/faculty/${encodeURIComponent(empId)}/restore`, {
        method: 'POST',
        headers: authHeaders()
      });
      const data = await res.json();
      if (data.success) {
        showToast('Restored successfully.');
        fetchDeleted();
        refetchFaculty();
      } else {
        showToast(data.message || 'Error restoring.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSyncing(false);
    }
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const XLSX = await import('xlsx');
        const bstr = evt.target.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws);

        const cleanField = (v) => {
          const s = String(v ?? '').trim();
          return s.toUpperCase() === 'N/A' ? '' : s;
        };
        const payload = data.map(row => ({
          empId: cleanField(row.empId || row['Employee ID'] || row.id),
          name: cleanField(row.name || row['Name of the Faculty'] || row['Name']),
          designation: cleanField(row.designation || row['Designation']),
          department: cleanField(row.department || row['Department']) || 'CSE',
          capacity: Number(row.capacity || row['Capacity']) || getDefaultCapacity(cleanField(row.designation || row['Designation'])),
          email: cleanField(row.email || row['Email']),
          mobile: cleanField(row.mobile || row['Mobile No'] || row['Mobile Number'])
        })).filter(r => r.empId && r.name && r.designation);

        if (payload.length === 0) {
          showToast('No valid rows found. Ensure Employee ID, Name, and Designation columns are present.');
          return;
        }

        setSyncing(true);
        const res = await fetch(`${API}/deva/faculty/import`, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ faculty: payload })
        });
        const resData = await res.json();
        if (resData.success) {
          showToast(resData.message || 'Import successful.');
          refetchFaculty();
        } else {
          showToast(resData.message || 'Import failed.');
        }
      } catch (err) {
        console.error(err);
        showToast('Error parsing file.');
      } finally {
        setSyncing(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  // ── Open Add modal ─────────────────────────────────────
  const openAdd = () => {
    setEditTarget(null);
    resetForm(EMPTY_FORM);
    setShowModal(true);
  };

  // ── Open Edit modal ────────────────────────────────────
  const openEdit = (f) => {
    setEditTarget(f);
    resetForm({
      ...EMPTY_FORM,
      ...f,
      mobile: f.mobile === 'N/A' ? '' : (f.mobile || ''),
      email: f.email === 'N/A' ? '' : (f.email || ''),
    });
    setShowModal(true);
  };

  // handleSave is now handled by useApiForm's handleSubmit

  // ── Delete ─────────────────────────────────────────────
  const handleDelete = async () => {
    try {
      setSyncing(true);

      const res = await fetch(`${API}/deva/faculty/${encodeURIComponent(deleteConfirm.empId)}`, {
        method: 'DELETE',
        headers: authHeaders()
      });
      const data = await res.json();

      if (!res.ok || !data?.success) {
        console.error('[FacultyPage] Delete failed:', { status: res.status, message: data?.message });
        showToast(data?.message || 'Could not delete faculty record.');
        return;
      }
      // After successful delete, refetch all data to ensure consistency
      await refetchFaculty();
      setDeleteConfirm(null);
      showToast('Faculty record deleted successfully.');
    } catch (err) {
      console.error('[FacultyPage] Error deleting faculty:', err.message, err);
      showToast('Network error while deleting faculty record.');
    } finally {
      setSyncing(false);
    }
  };

  // ── Export CSV ─────────────────────────────────────────
  const exportCSV = () => {
    const headers = ['Sl.No', 'Employee ID', 'Name of the Faculty', 'Department', 'Designation', 'Joining Date', 'Relieving Date', 'L', 'T', 'P', 'Allocated', 'Capacity', 'Remaining', 'Workload %', 'Status'];
    const rows = mergedList.map(f => [
      f.slNo || '', f.empId, `"${f.name}"`, `"${f.department || 'CSE'}"`, `"${f.designation}"`,
      f.joiningDate ? new Date(f.joiningDate).toLocaleDateString('en-GB').replace(/\//g, '-') : '',
      f.relievingDate ? new Date(f.relievingDate).toLocaleDateString('en-GB').replace(/\//g, '-') : '',
      f.lectureHours, f.tutorialHours, f.practicalHours,
      f.allocated, f.capacity, f.remaining,
      f.workloadPercentage ? `${f.workloadPercentage}%` : '0%',
      f.status || 'Available'
    ]);
    const csv = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, 'faculty_list.csv')
      .then(() => showToast('Exported as faculty_list.csv'))
      .catch((err) => showToast(err.message || 'Export failed.'));
  };

  const exportFacultyDetailsCSV = () => {
    const headers = ['Employee ID', 'Name of the Faculty', 'Email', 'Designation', 'Mobile Number', 'Joining Date', 'Relieving Date'];
    const rows = mergedList.map(f => {
      const formatDate = (dateStr) => {
        if (!dateStr) return 'N/A';
        try {
          return new Date(dateStr).toISOString().split('T')[0];
        } catch {
          return dateStr;
        }
      };
      
      return [
        f.empId,
        `"${f.name || ''}"`,
        `"${f.email || 'N/A'}"`,
        `"${f.designation || ''}"`,
        `"${f.mobile || 'N/A'}"`,
        formatDate(f.joiningDate),
        formatDate(f.relievingDate)
      ];
    });
    const csv = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, 'faculty_details.csv')
      .then(() => showToast('Exported as faculty_details.csv'))
      .catch((err) => showToast(err.message || 'Export failed.'));
  };

  const getDesigClass = (desig) => {
    if (!desig) return '';
    const d = desig.toLowerCase();
    if (d.includes('head')) return 'desig-head';
    if (d.includes('professor')) return 'desig-prof';
    if (d.includes('assistant')) return 'desig-asst';
    return '';
  };

  if (loading) {
    return <div className="fp-wrapper"><div className="fp-empty">Loading faculty list…</div></div>;
  }

  return (
    <div className="fp-wrapper">
      {/* ── Floating Directional Scroll Controls (Top-Right) ── */}
      <FacultyScrollController tableWrapRef={tableWrapRef} />

      {/* ── Header bar ── */}
      <div className="fp-topbar">
        <div className="fp-topbar-left">
          <h2 className="fp-heading">Faculty List</h2>
          <span className="fp-count-badge">{mergedList.length} Members</span>
        </div>
        <div className="fp-topbar-right">
          {/* Search */}
          <div className="fp-search-wrap">
            <svg className="fp-search-icon" xmlns="http://www.w3.org/2000/svg" width="15" height="15"
              viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              className="fp-search"
              placeholder={isDragMode ? 'Search disabled in reorder mode' : 'Search by name or employee ID…'}
              value={search}
              onChange={e => setSearch(e.target.value)}
              disabled={isDragMode}
              style={isDragMode ? { opacity: 0.45, cursor: 'not-allowed' } : undefined}
            />
            {search && (
              <button className="fp-search-clear" onClick={() => setSearch('')}>✕</button>
            )}
          </div>

          {/* Reorder toggle */}
          <button
            className={`fp-btn ${isDragMode ? 'fp-btn-drag-done' : 'fp-btn-reorder'}`}
            onClick={toggleDragMode}
            title={isDragMode ? 'Exit reorder mode' : 'Drag rows to reorder faculty positions'}
          >
            {isDragMode ? (
              <>
                <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                Done Reordering
              </>
            ) : (
              <>
                <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" />
                  <line x1="8" y1="18" x2="21" y2="18" />
                  <line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" />
                  <line x1="3" y1="18" x2="3.01" y2="18" />
                </svg>
                Reorder
              </>
            )}
          </button>

          {!isDragMode && (
            <button className="fp-btn fp-btn-reorder" onClick={autoSortByDesignation} title="Auto-sort list by designation priority">
              <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" /><polyline points="19 12 12 19 5 12" />
              </svg>
              Auto-Sort
            </button>
          )}

          {/* Download */}
          {isAdmin && (
            <>
              <button className="fp-btn fp-btn-export" onClick={exportCSV}>
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                Export Workload
              </button>
              <button className="fp-btn fp-btn-export" onClick={exportFacultyDetailsCSV}>
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                Export Details
              </button>
            </>
          )}

          {isAdmin && (
            <>
              <button className="fp-btn fp-btn-reorder" onClick={toggleRestoreMode}>
                {restoreMode ? 'Exit Restore Mode' : 'View Deleted'}
              </button>
              <input type="file" accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel" ref={fileInputRef} style={{ display: 'none' }} onChange={handleFileChange} />
              <button className="fp-btn fp-btn-export" onClick={() => fileInputRef.current?.click()}>
                Import CSV
              </button>
            </>
          )}
          {/* Add Faculty */}
          <button className="fp-btn fp-btn-add" onClick={openAdd}>
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Add Faculty
          </button>
        </div>
      </div>

      {/* ── Drag mode banner ── */}
      {isDragMode && (
        <div className="fp-drag-banner">
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="5 9 2 12 5 15" /><polyline points="19 9 22 12 19 15" />
            <line x1="2" y1="12" x2="22" y2="12" />
          </svg>
          Drag mode active — grab the <strong>⠿</strong> handle on any row and drop it to reorder. Click <strong>Done Reordering</strong> when finished.
        </div>
      )}

      {/* ── Search result count ── */}
      {search && !isDragMode && (
        <p className="fp-result-info">
          Showing <strong>{filtered.length}</strong> result{filtered.length !== 1 ? 's' : ''} for &quot;{search}&quot;
        </p>
      )}

      {/* ── Table (Web) / Mobile App Cards (Android/iOS Native) ── */}
      {isMobile ? (
        <div className="nm-card-list">
          {displayList.length === 0 ? (
            <div className="nm-card" style={{ textAlign: 'center', color: '#64748b', padding: '24px' }}>
              {restoreMode ? 'No deleted records.' : 'No faculty records found.'}
            </div>
          ) : (
            displayList.map((f, i) => {
              const initials = String(f.name || 'F')
                .replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s*/i, '')
                .trim()
                .split(/\s+/)
                .map((w) => w[0])
                .filter(Boolean)
                .slice(0, 2)
                .join('')
                .toUpperCase() || 'F';
              const statusTone =
                f.status === 'Available'
                  ? 'nm-badge-green'
                  : f.status === 'Nearly Full'
                  ? 'nm-badge-amber'
                  : f.status === 'Overloaded'
                  ? 'nm-badge-red'
                  : 'nm-badge-slate';
              return (
                <div key={f.empId} className="nm-card">
                  <div className="nm-card-head">
                    <div className="nm-card-identity">
                      <span className="nm-avatar">{initials}</span>
                      <div className="nm-card-title-wrap">
                        <h4 className="nm-card-title">{f.name}</h4>
                        <div className="nm-card-sub">
                          <span>#{i + 1}</span>
                          <span>ID: <strong>{f.empId}</strong></span>
                          <span>{f.department || 'CSE'}</span>
                        </div>
                      </div>
                    </div>
                    <span className={`nm-badge ${statusTone}`}>{f.status || 'Available'}</span>
                  </div>

                  <div className="nm-card-meta-row">
                    <span className="nm-badge nm-badge-indigo">{f.designation || 'Faculty'}</span>
                    {f.mobile && <span>📱 {f.mobile}</span>}
                  </div>

                  <div className="nm-metrics-grid cols-5">
                    <div className="nm-metric-tile">
                      <span className="nm-metric-label">L / T / P</span>
                      <span className="nm-metric-val">{f.lectureHours || 0}/{f.tutorialHours || 0}/{f.practicalHours || 0}</span>
                    </div>
                    <div className="nm-metric-tile">
                      <span className="nm-metric-label">Alloc</span>
                      <span className="nm-metric-val">{f.allocated || 0}</span>
                    </div>
                    <div className="nm-metric-tile">
                      <span className="nm-metric-label">Cap</span>
                      <span className="nm-metric-val">{f.capacity || 0}</span>
                    </div>
                    <div className="nm-metric-tile">
                      <span className="nm-metric-label">Rem</span>
                      <span className="nm-metric-val">{f.remaining ?? (f.capacity || getDefaultCapacity(f.designation))}</span>
                    </div>
                    <div className="nm-metric-tile">
                      <span className="nm-metric-label">Load</span>
                      <span className="nm-metric-val">{f.workloadPercentage ? `${f.workloadPercentage}%` : '0%'}</span>
                    </div>
                  </div>

                  {!isDragMode && (
                    <div className="nm-card-actions">
                      {restoreMode ? (
                        <button type="button" className="nm-action-btn nm-action-primary" onClick={() => handleRestore(f.empId)}>
                          ↺ Restore Faculty
                        </button>
                      ) : (
                        <>
                          <button type="button" className="nm-action-btn nm-action-edit" onClick={() => openEdit(f)}>
                            ✎ Edit
                          </button>
                          <button type="button" className="nm-action-btn nm-action-delete" onClick={() => setDeleteConfirm(f)}>
                            🗑 Delete
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
      <div className="fp-table-wrap" ref={tableWrapRef}>
        <table className="fp-table">
          <thead>
            <tr>
              {isDragMode && <th className="fp-th-grip" title="Drag to reorder">⠿</th>}
              <th>S.No.</th>
              <th className="fp-th-empid">Emp ID</th>
              <th className="fp-th-name">Name of the Faculty</th>
              <th>Designation</th>
              <th>Mobile</th>
              <th>Email</th>
              <th>Joining Date</th>
              <th>Relieving Date</th>
              <th>Department</th>
              <th title="Lecture Hours">L</th>
              <th title="Tutorial Hours">T</th>
              <th title="Practical Hours">P</th>
              <th>Allocated</th>
              <th>Capacity</th>
              <th>Remaining</th>
              <th>Workload %</th>
              <th>Status</th>
              {!isDragMode && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {displayList.length === 0 ? (
              <tr><td colSpan={18} className="fp-empty">{restoreMode ? 'No deleted records.' : 'No records found.'}</td></tr>
            ) : (
              displayList.map((f, i) => (
                <tr
                  key={f.empId}
                  className={[
                    i % 2 === 0 ? 'fp-row-even' : 'fp-row-odd',
                    isDragMode ? 'fp-row-draggable' : '',
                    isDragMode && dragOverIdx === i ? 'fp-row-dragover' : '',
                  ].filter(Boolean).join(' ')}
                  style={{ cursor: isDragMode ? 'grab' : undefined }}
                  draggable={isDragMode}
                  onDragStart={isDragMode ? e => handleDragStart(e, i) : undefined}
                  onDragOver={isDragMode ? e => handleDragOver(e, i) : undefined}
                  onDrop={isDragMode ? e => handleDrop(e, i) : undefined}
                  onDragEnd={isDragMode ? handleDragEnd : undefined}
                >
                  {isDragMode && (
                    <td className="fp-td-grip">
                      <span className="fp-grip-icon" title="Drag to reorder">⠿</span>
                    </td>
                  )}
                  <td>{i + 1}</td>
                  <td className="fp-td-empid">{f.empId}</td>
                  <td className="fp-td-name">{f.name}</td>
                  <td>
                    <span className={`fp-desig-badge ${getDesigClass(f.designation)}`}>
                      {f.designation}
                    </span>
                  </td>
                  <td>{f.mobile || 'N/A'}</td>
                  <td>{f.email || 'N/A'}</td>
                  <td>{f.joiningDate ? new Date(f.joiningDate).toLocaleDateString('en-GB').replace(/\//g, '-') : 'N/A'}</td>
                  <td>{f.relievingDate ? new Date(f.relievingDate).toLocaleDateString('en-GB').replace(/\//g, '-') : '-'}</td>
                  <td>{f.department || 'CSE'}</td>
                  <td>{f.lectureHours}</td>
                  <td>{f.tutorialHours}</td>
                  <td>{f.practicalHours}</td>
                  <td>
                    <strong style={{ color: f.status === 'Overloaded' ? '#dc2626' : 'inherit' }}>
                      {f.allocated || 0}
                    </strong>
                  </td>
                  <td>{f.capacity}</td>
                  <td>{f.remaining ?? (f.capacity || getDefaultCapacity(f.designation))}</td>
                  <td>{f.workloadPercentage ? `${f.workloadPercentage}%` : '0%'}</td>
                  <td style={{ fontWeight: 'bold', color: f.status === 'Available' ? '#22c55e' : f.status === 'Nearly Full' ? '#eab308' : f.status === 'Full' ? '#f97316' : '#ef4444' }}>
                    {f.status}
                  </td>
                  {!isDragMode && (
                    <td className="fp-td-actions">
                      {restoreMode ? (
                        <button className="fp-action-btn fp-add" onClick={() => handleRestore(f.empId)}>Restore</button>
                      ) : (
                        <>
                          <button className="fp-action-btn fp-edit" onClick={() => openEdit(f)} title="Edit">
                            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24"
                              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                            </svg>
                            Edit
                          </button>
                          <button className="fp-action-btn fp-delete" onClick={() => setDeleteConfirm(f)} title="Delete">
                            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24"
                              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="3 6 5 6 21 6" />
                              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                              <path d="M10 11v6" /><path d="M14 11v6" />
                              <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                            </svg>
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      )}

      {/* ── Add / Edit Modal ── */}
      {showModal && (
        <div className="fp-overlay" onClick={() => setShowModal(false)}>
          <div className="fp-modal" onClick={e => e.stopPropagation()}>
            <div className="fp-modal-header">
              <h3>{editTarget ? 'Edit Faculty' : 'Add Faculty'}</h3>
              <button className="fp-modal-close" onClick={() => setShowModal(false)}>✕</button>
            </div>
            <form className="fp-modal-form" onSubmit={handleSubmit}>
              {errors._form && <ErrorMessage error={errors._form} />}
              <div className="fp-form-grid">
                <FormGroup className="fp-form-group">
                  <label>Employee ID *</label>
                  <input name="empId" minLength={3} maxLength={20} pattern="[A-Za-z0-9_\-\.@]+" value={form.empId} onChange={handleChange} ref={registerField('empId')} aria-invalid={!!errors.empId}
                    placeholder="e.g. 1234" required disabled={!isAdmin && !!editTarget} />
                  <ErrorMessage error={errors.empId} />
                </FormGroup>
                <FormGroup className="fp-form-group fp-form-full">
                  <label>Name of Faculty *</label>
                  <input name="name" minLength={2} maxLength={100} value={form.name} onChange={handleChange} ref={registerField('name')} aria-invalid={!!errors.name}
                    placeholder="e.g. Dr. John Smith" required />
                  <ErrorMessage error={errors.name} />
                </FormGroup>
                <FormGroup className="fp-form-group fp-form-full">
                  <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Designation *</span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowDesignationModal(true)}
                        style={{ background: 'none', border: 'none', color: '#3b82f6', cursor: 'pointer', fontSize: '12px', textDecoration: 'underline' }}
                      >
                        Manage Designations
                      </button>
                    )}
                  </label>
                  <select name="designation" value={form.designation} onChange={handleChange} ref={registerField('designation')} aria-invalid={!!errors.designation}
                    required>
                    <option value="">Select Designation</option>
                    {designations.map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                  <ErrorMessage error={errors.designation} />
                </FormGroup>
                <FormGroup className="fp-form-group">
                  <label>Mobile No</label>
                  <input name="mobile" type="tel" pattern="[0-9]{10}" maxLength="10" title="Must be exactly 10 digits" value={form.mobile} onChange={handleChange} ref={registerField('mobile')} aria-invalid={!!errors.mobile}
                    placeholder="e.g. 9876543210" />
                  <ErrorMessage error={errors.mobile} />
                </FormGroup>
                <FormGroup className="fp-form-group">
                  <label>Email</label>
                  <input name="email" type="email" value={form.email} onChange={handleChange} ref={registerField('email')} aria-invalid={!!errors.email}
                    placeholder="e.g. john@example.com" />
                  <ErrorMessage error={errors.email} />
                </FormGroup>
                <FormGroup className="fp-form-group">
                  <label>Capacity *</label>
                  <input name="capacity" type="number" min="1" max="60" value={form.capacity || ''} onChange={handleChange} ref={registerField('capacity')} aria-invalid={!!errors.capacity}
                    placeholder="e.g. 18" required />
                  <ErrorMessage error={errors.capacity} />
                </FormGroup>
                <FormGroup className="fp-form-group">
                  <label>Joining Date</label>
                  <input name="joiningDate" type="date" value={form.joiningDate ? form.joiningDate.substring(0, 10) : ''} onChange={handleChange} ref={registerField('joiningDate')} aria-invalid={!!errors.joiningDate} />
                  <ErrorMessage error={errors.joiningDate} />
                </FormGroup>
                <FormGroup className="fp-form-group">
                  <label>Relieving Date</label>
                  <input name="relievingDate" type="date" value={form.relievingDate ? form.relievingDate.substring(0, 10) : ''} onChange={handleChange} ref={registerField('relievingDate')} aria-invalid={!!errors.relievingDate} />
                  <ErrorMessage error={errors.relievingDate} />
                </FormGroup>

              </div>
              <div className="fp-modal-actions">
                <button type="button" className="fp-btn fp-btn-cancel" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="fp-btn fp-btn-add" disabled={isSubmitting}>{isSubmitting ? 'Saving...' : (editTarget ? 'Update' : 'Add Faculty')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* -- Delete Confirm -- */}
      {deleteConfirm && (
        <div className="fp-overlay" onClick={() => setDeleteConfirm(null)}>
          <div className="fp-modal fp-modal-sm" onClick={e => e.stopPropagation()}>
            <div className="fp-modal-header">
              <h3>Confirm Delete</h3>
              <button className="fp-modal-close" onClick={() => setDeleteConfirm(null)}>✕</button>
            </div>
            <p className="fp-confirm-text">
              Are you sure you want to delete <strong>{deleteConfirm.name}</strong> (ID: {deleteConfirm.empId})?
            </p>
            <div className="fp-modal-actions">
              <button className="fp-btn fp-btn-cancel" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="fp-btn fp-btn-danger" onClick={handleDelete}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Toast ── */}
      {showDesignationModal && (
        <DesignationManagementModal
          onClose={() => setShowDesignationModal(false)}
          onUpdated={() => {
            fetchDesignationsList();
            refetchFaculty();
          }}
        />
      )}
    </div>
  );
};

// designation → color class helper
const getDesigClass = (d = '') => {
  const dl = d.toLowerCase();
  if (dl.includes('professor & dean') || dl.includes('hod')) return 'fp-desig-dean';
  if (dl.includes('assoc')) return 'fp-desig-assoc';
  if (dl.includes('sr.')) return 'fp-desig-senior';
  if (dl.includes('senior level')) return 'fp-desig-senior';
  if (dl.includes('entry level')) return 'fp-desig-entry';
  if (dl.includes('contract')) return 'fp-desig-contract';
  if (dl.includes('cap') || dl === 'cap') return 'fp-desig-cap';
  if (dl.includes('ta') || dl === 'ta') return 'fp-desig-ta';
  if (dl.includes('teaching')) return 'fp-desig-ta';
  if (dl.includes('internal')) return 'fp-desig-cap';
  return 'fp-desig-default';
};

export default FacultyPage;

