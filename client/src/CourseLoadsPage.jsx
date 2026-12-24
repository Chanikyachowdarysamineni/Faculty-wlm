import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import API from './config';
import { fetchJsonWithRetry } from './utils/apiFetchAll';
import { useAcademicPeriod } from './AcademicPeriodContext';
import { exportAsCSV, exportAsExcel, exportAsPDF } from './utils/exportUtils';
import { useMobileExperience } from './utils/mobileApp';
import { useAuth } from './AuthContext';
import MobileAppTopBar from './components/MobileAppTopBar';
import './CourseLoadsPage.css';
import './WorkloadPage.css'; // Use workload styling

const CourseLoadsPage = () => {
  const navigate = useNavigate();
  const isMobile = useMobileExperience();
  const { currentUser, onLogout } = useAuth();
  const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'Admin' || Boolean(currentUser?.canAccessAdmin);
  const { selectedAcademicYear, selectedSemester } = useAcademicPeriod();
  
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const [filters, setFilters] = useState({
    academicYear: selectedAcademicYear,
    semesterType: selectedSemester,
    program: '',
    year: '',
    search: ''
  });
  
  const [availableFilters, setAvailableFilters] = useState({
    academicYears: [],
    semesterTypes: [],
    programs: [],
    yearsPerProgram: {},
    allYears: []
  });

  const [data, setData] = useState([]);

  // Mouse scroll handling & container ref
  const tableContainerRef = useRef(null);
  const isDraggingRef = useRef(false);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const scrollLeftRef = useRef(0);
  const scrollTopRef = useRef(0);

  const scrollHorizontal = (offset) => {
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollBy({ left: offset, behavior: 'smooth' });
    }
  };

  const scrollVertical = (offset) => {
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollBy({ top: offset, behavior: 'smooth' });
    }
  };

  const handleMouseDown = (e) => {
    if (e.button !== 0) return;
    if (['INPUT', 'SELECT', 'BUTTON', 'A', 'TEXTAREA'].includes(e.target.tagName)) return;
    isDraggingRef.current = true;
    startXRef.current = e.pageX - (tableContainerRef.current?.offsetLeft || 0);
    startYRef.current = e.pageY - (tableContainerRef.current?.offsetTop || 0);
    scrollLeftRef.current = tableContainerRef.current?.scrollLeft || 0;
    scrollTopRef.current = tableContainerRef.current?.scrollTop || 0;
    if (tableContainerRef.current) {
      tableContainerRef.current.style.cursor = 'grabbing';
      tableContainerRef.current.style.userSelect = 'none';
    }
  };

  const handleMouseMove = (e) => {
    if (!isDraggingRef.current || !tableContainerRef.current) return;
    e.preventDefault();
    const x = e.pageX - (tableContainerRef.current.offsetLeft || 0);
    const y = e.pageY - (tableContainerRef.current.offsetTop || 0);
    const walkX = (x - startXRef.current) * 1.5;
    const walkY = (y - startYRef.current) * 1.5;
    tableContainerRef.current.scrollLeft = scrollLeftRef.current - walkX;
    tableContainerRef.current.scrollTop = scrollTopRef.current - walkY;
  };

  const handleMouseUp = () => {
    isDraggingRef.current = false;
    if (tableContainerRef.current) {
      tableContainerRef.current.style.cursor = 'grab';
      tableContainerRef.current.style.removeProperty('user-select');
    }
  };

  const handleMouseLeave = () => {
    if (isDraggingRef.current && tableContainerRef.current) {
      isDraggingRef.current = false;
      tableContainerRef.current.style.cursor = 'grab';
      tableContainerRef.current.style.removeProperty('user-select');
    }
  };

  const handleWheel = (e) => {
    if (!tableContainerRef.current) return;
    if (e.shiftKey || e.altKey) {
      tableContainerRef.current.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  };

  const toRoman = (val) => {
    const map = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV', 'I': 'I', 'II': 'II', 'III': 'III', 'IV': 'IV' };
    return map[String(val)] || val;
  };

  const romanOrder = { 'I': 1, 'II': 2, 'III': 3, 'IV': 4, '1': 1, '2': 2, '3': 3, '4': 4 };

  // Load available filters
  useEffect(() => {
    const loadFilters = async () => {
      try {
        const token = localStorage.getItem('wlm_token');
        const headers = { 'Authorization': `Bearer ${token}` };
        const queryParams = new URLSearchParams();
        if (selectedAcademicYear) queryParams.append('academicYear', selectedAcademicYear);
        if (selectedSemester) queryParams.append('semesterType', selectedSemester);
        const res = await fetchJsonWithRetry(`${API}/deva/course-loads/filters?${queryParams.toString()}`, { headers });
        if (res && res.success) {
          const payload = res.data.data || res.data; // Handle double-wrapping if present
          const progs = Array.from(new Set(payload.programs || [])).sort();
          const yppRaw = payload.yearsPerProgram || {};
          
          const ypp = {};
          const programList = progs.length > 0 ? progs : ['B.Tech', 'M.Tech'];
          for (const prog of programList) {
            let yrList = (yppRaw[prog] || []).map(toRoman).filter(y => y && y !== 'M.Tech' && y !== 'Other');
            if (yrList.length === 0) {
              yrList = prog === 'M.Tech' ? ['I', 'II'] : ['I', 'II', 'III', 'IV'];
            }
            ypp[prog] = Array.from(new Set(yrList)).sort((a, b) => (romanOrder[a] || 99) - (romanOrder[b] || 99));
          }

          const ayList = Array.from(new Set(Object.values(ypp).flat()))
            .filter(y => y && y !== 'M.Tech' && y !== 'Other')
            .sort((a, b) => (romanOrder[a] || 99) - (romanOrder[b] || 99));

          setAvailableFilters({
            academicYears: payload.academicYears || [],
            semesterTypes: payload.semesterTypes || [],
            programs: programList,
            yearsPerProgram: ypp,
            allYears: ayList.length > 0 ? ayList : ['I', 'II', 'III', 'IV']
          });
          
          const nextAcYear = payload.academicYears && payload.academicYears.includes(selectedAcademicYear)
            ? selectedAcademicYear
            : ((payload.academicYears && payload.academicYears[0]) || '');
          const nextSem = payload.semesterTypes && payload.semesterTypes.includes(selectedSemester)
            ? selectedSemester
            : ((payload.semesterTypes && payload.semesterTypes[0]) || '');

          setFilters(prev => ({
            ...prev,
            academicYear: nextAcYear,
            semesterType: nextSem,
          }));
          if (!nextAcYear || !nextSem) {
            setLoading(false);
          }
        } else {
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load filters', err);
        setLoading(false);
      }
    };
    loadFilters();
  }, [selectedAcademicYear, selectedSemester]);

  // Load data
  const loadData = useCallback(async () => {
    if (!filters.academicYear || !filters.semesterType) {
      setLoading(false);
      return;
    }
    
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('wlm_token');
      const headers = { 'Authorization': `Bearer ${token}` };
      
      const queryParams = new URLSearchParams();
      if (filters.academicYear) queryParams.append('academicYear', filters.academicYear);
      if (filters.semesterType) queryParams.append('semesterType', filters.semesterType);
      if (filters.program) queryParams.append('program', filters.program);
      if (filters.year) queryParams.append('year', filters.year);
      if (filters.search) queryParams.append('search', filters.search);
      
      const res = await fetch(`${API}/deva/course-loads?${queryParams.toString()}`, { headers });
      const json = await res.json();
      
      if (res.ok && json.success) {
        const fetchedData = json.data || [];
        setData(fetchedData);
        // Discover any programs or years in loaded data and merge
        const dataProgs = fetchedData.map(p => p.program).filter(Boolean);
        const dataYears = fetchedData.flatMap(p => (p.years || []).map(y => toRoman(y.year)))
          .filter(y => y && y !== 'M.Tech' && y !== 'Other');

        if (dataProgs.length > 0 || dataYears.length > 0) {
          setAvailableFilters(prev => {
            const mergedPrograms = Array.from(new Set([...prev.programs, ...dataProgs])).sort();
            const mergedAllYears = Array.from(new Set([...prev.allYears.map(toRoman), ...dataYears]))
              .filter(y => y && y !== 'M.Tech' && y !== 'Other')
              .sort((a, b) => (romanOrder[a] || 99) - (romanOrder[b] || 99));

            const updatedYpp = { ...prev.yearsPerProgram };
            fetchedData.forEach(p => {
              if (p.program && Array.isArray(p.years)) {
                const pYears = p.years.map(y => toRoman(y.year)).filter(y => y && y !== 'M.Tech' && y !== 'Other');
                const existing = updatedYpp[p.program] || [];
                updatedYpp[p.program] = Array.from(new Set([...existing, ...pYears]))
                  .sort((a, b) => (romanOrder[a] || 99) - (romanOrder[b] || 99));
              }
            });

            return {
              ...prev,
              programs: mergedPrograms,
              yearsPerProgram: updatedYpp,
              allYears: mergedAllYears.length > 0 ? mergedAllYears : ['I', 'II', 'III', 'IV']
            };
          });
        }
      } else {
        setError(json.message || 'Failed to fetch course loads');
      }
    } catch (err) {
      setError('Network error loading course loads');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Real-time synchronization
  useEffect(() => {
    const handleReload = () => {
      loadData();
    };
    window.addEventListener('wlm:workloads_reload', handleReload);
    window.addEventListener('wlm:allocations_reload', handleReload);
    return () => {
      window.removeEventListener('wlm:workloads_reload', handleReload);
      window.removeEventListener('wlm:allocations_reload', handleReload);
    };
  }, [loadData]);

  const handleFilterChange = (field, value) => {
    setFilters(prev => {
      const newFilters = { ...prev, [field]: value };
      if (field === 'program' && newFilters.program !== prev.program) {
        newFilters.year = ''; // cascade reset year
      }
      return newFilters;
    });
  };

  const displayYears = useMemo(() => {
    if (filters.program) {
      if (availableFilters.yearsPerProgram && availableFilters.yearsPerProgram[filters.program]?.length > 0) {
        return availableFilters.yearsPerProgram[filters.program]
          .map(toRoman)
          .filter(y => y && y !== 'M.Tech' && y !== 'Other')
          .sort((a, b) => (romanOrder[a] || 99) - (romanOrder[b] || 99));
      }
      if (filters.program === 'M.Tech') return ['I', 'II'];
      if (filters.program === 'B.Tech') return ['I', 'II', 'III', 'IV'];
    }
    if (availableFilters.allYears && availableFilters.allYears.length > 0) {
      return availableFilters.allYears
        .map(toRoman)
        .filter(y => y && y !== 'M.Tech' && y !== 'Other')
        .sort((a, b) => (romanOrder[a] || 99) - (romanOrder[b] || 99));
    }
    const unionedYears = new Set();
    Object.values(availableFilters.yearsPerProgram || {}).forEach(yrList => {
      (yrList || []).forEach(y => {
        const rom = toRoman(y);
        if (rom && rom !== 'M.Tech' && rom !== 'Other') unionedYears.add(rom);
      });
    });
    const res = Array.from(unionedYears).sort((a, b) => (romanOrder[a] || 99) - (romanOrder[b] || 99));
    return res.length > 0 ? res : ['I', 'II', 'III', 'IV'];
  }, [filters.program, availableFilters]);

  const flatCourses = useMemo(() => {
    if (!Array.isArray(data)) return [];
    return data.flatMap(progGroup => 
      (progGroup.years || []).flatMap(yearGroup => 
        (yearGroup.courses || []).map(course => ({
          program: progGroup.program,
          year: yearGroup.year,
          ...course
        }))
      )
    );
  }, [data]);

  const totals = useMemo(() => {
    let totalAllocated = 0;
    let totalNotAllocated = 0;
    flatCourses.forEach(c => {
      totalAllocated += Array.isArray(c.allocatedSections) ? c.allocatedSections.length : 0;
      totalNotAllocated += Array.isArray(c.notAllocatedSections) ? c.notAllocatedSections.length : 0;
    });
    return {
      totalCourses: flatCourses.length,
      totalAllocated,
      totalNotAllocated
    };
  }, [flatCourses]);

  const getExportColumns = () => [
    { 
      header: 'Program', 
      value: (r) => r.__isTotal ? r.program : (r.program || '')
    },
    { 
      header: 'Sl. No.', 
      value: (r, i) => r.__isTotal ? '' : (i + 1)
    },
    { 
      header: 'Year', 
      value: (r) => r.__isTotal ? '' : `${toRoman(r.year)} Year`
    },
    { 
      header: 'Sem', 
      value: (r) => {
        if (r.__isTotal) return '';
        if (r.semester) {
          return r.semester.charAt(0).toUpperCase() + r.semester.slice(1).toLowerCase();
        }
        if (filters.semesterType) {
          return filters.semesterType.charAt(0).toUpperCase() + filters.semesterType.slice(1).toLowerCase();
        }
        return '—';
      }
    },
    { 
      header: 'Course Name', 
      value: (r) => r.__isTotal ? '' : (r.courseName || '')
    },
    { 
      header: 'Course Code', 
      value: (r) => r.__isTotal ? '' : (r.courseCode || '')
    },
    { 
      header: 'Sections Allocated', 
      value: (r) => {
        if (r.__isTotal) return r.allocatedSections;
        if (Array.isArray(r.allocatedSections) && r.allocatedSections.length > 0) {
          return `${r.allocatedSections.join(', ')} (${r.allocatedSections.length})`;
        }
        return 'None';
      }
    },
    { 
      header: 'Sections Not Allocated', 
      value: (r) => {
        if (r.__isTotal) return r.notAllocatedSections;
        if (Array.isArray(r.notAllocatedSections) && r.notAllocatedSections.length > 0) {
          return `${r.notAllocatedSections.join(', ')} (${r.notAllocatedSections.length})`;
        }
        return 'All Allocated ✓';
      }
    }
  ];

  const handleExport = (type = 'excel') => {
    if (flatCourses.length === 0) return;

    const totalRow = {
      __isTotal: true,
      program: `TOTAL (${totals.totalCourses} courses)`,
      allocatedSections: `${totals.totalAllocated} sections`,
      notAllocatedSections: `${totals.totalNotAllocated} sections`
    };

    const academicYearStr = filters.academicYear ? filters.academicYear.replace(/[^a-zA-Z0-9_-]/g, '_') : 'All';
    const semesterStr = filters.semesterType ? filters.semesterType.toUpperCase() : 'All';
    const fileName = `Course_Loads_${academicYearStr}_${semesterStr}`;
    const title = `Course Loads - Academic Year: ${filters.academicYear || 'All'} - Semester: ${filters.semesterType || 'All'}`;

    const config = {
      fileName,
      sheetName: 'Course Loads',
      title,
      columns: getExportColumns(),
      rows: [...flatCourses, totalRow]
    };

    if (type === 'excel') exportAsExcel(config);
    else if (type === 'csv') exportAsCSV(config);
    else if (type === 'pdf') exportAsPDF(config);
  };

  return (
    <div className="course-loads-page">
      {isMobile && (
        <MobileAppTopBar
          title="Course Loads"
          subtitle={`${flatCourses.length} courses`}
          user={currentUser}
          isAdmin={isAdmin}
          onBack={() => navigate('/dashboard')}
          backLabel="Back to Dashboard"
          onOpenProfile={() => navigate('/profile')}
          onLogout={onLogout}
        />
      )}
      <div className="clp-header-sticky">
        <div className="clp-topbar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          {!isMobile && (
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <button className="clp-back-btn" onClick={() => {
              try { sessionStorage.setItem('wlm_dash_mode', 'admin'); } catch {}
              navigate('/dashboard');
            }}>
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="19" y1="12" x2="5" y2="12"></line>
                <polyline points="12 19 5 12 12 5"></polyline>
              </svg>
              Back to Dashboard
            </button>
            <h1>Course Loads</h1>
            <span className="wl-count-badge" style={{ marginLeft: '4px' }}>
              {flatCourses.length} courses
            </span>
          </div>
          )}

          <div className="clp-export-bar" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="wl-btn wl-btn-export"
              onClick={() => handleExport('excel')}
              disabled={flatCourses.length === 0}
              title="Export Course Loads to Excel"
              style={{ padding: '8px 14px', fontSize: '13px', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: flatCourses.length === 0 ? 'not-allowed' : 'pointer' }}
            >
              ⬇ Export Excel
            </button>
            <button
              type="button"
              className="wl-btn"
              onClick={() => handleExport('csv')}
              disabled={flatCourses.length === 0}
              title="Export Course Loads to CSV"
              style={{ padding: '8px 12px', fontSize: '13px', fontWeight: 600, background: '#fff', color: '#1e293b', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: flatCourses.length === 0 ? 'not-allowed' : 'pointer' }}
            >
              CSV
            </button>
          </div>
        </div>

        <div className="clp-filters">
          <div className="clp-filter-group">
            <label>Academic Year</label>
            <select value={filters.academicYear} onChange={e => handleFilterChange('academicYear', e.target.value)}>
              {availableFilters.academicYears.map(ay => (
                <option key={ay} value={ay}>{ay}</option>
              ))}
            </select>
          </div>

          <div className="clp-filter-group">
            <label>Semester Type</label>
            <select value={filters.semesterType} onChange={e => handleFilterChange('semesterType', e.target.value)}>
              {availableFilters.semesterTypes.map(st => (
                <option key={st} value={st}>
                  {st.charAt(0).toUpperCase() + st.slice(1).toLowerCase()} Semester
                </option>
              ))}
            </select>
          </div>

          <div className="clp-filter-group">
            <label>Program</label>
            <select value={filters.program} onChange={e => handleFilterChange('program', e.target.value)}>
              <option value="">All Programs</option>
              {availableFilters.programs.map(p => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <div className="clp-filter-group">
            <label>Year</label>
            <select 
              value={filters.year} 
              onChange={e => handleFilterChange('year', e.target.value)}
            >
              <option value="">All Years</option>
              {displayYears.map(y => (
                <option key={y} value={y}>{toRoman(y)} Year</option>
              ))}
            </select>
          </div>

          <div className="clp-filter-group clp-search-group">
            <label>Search</label>
            <input 
              type="text" 
              placeholder="Code or Name..." 
              value={filters.search}
              onChange={e => handleFilterChange('search', e.target.value)}
            />
          </div>

          {/* Mouse scroll buttons (desktop only) */}
          <div className="clp-filter-group clp-desktop-only" style={{ justifyContent: 'flex-end' }}>
            <label>🖱️ Table Scroll</label>
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => scrollHorizontal(-350)}
                title="Scroll table left (or drag with mouse)"
                style={{ padding: '8px 10px', fontSize: '13px', background: '#fff', color: '#1e293b', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
              >
                ◀ Left
              </button>
              <button
                type="button"
                onClick={() => scrollHorizontal(350)}
                title="Scroll table right (or drag with mouse)"
                style={{ padding: '8px 10px', fontSize: '13px', background: '#fff', color: '#1e293b', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
              >
                Right ▶
              </button>
              <button
                type="button"
                onClick={() => scrollVertical(-250)}
                title="Scroll table up (or drag with mouse)"
                style={{ padding: '8px 10px', fontSize: '13px', background: '#fff', color: '#1e293b', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
              >
                ▲ Top
              </button>
              <button
                type="button"
                onClick={() => scrollVertical(250)}
                title="Scroll table down (or drag with mouse)"
                style={{ padding: '8px 10px', fontSize: '13px', background: '#fff', color: '#1e293b', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
              >
                Bottom ▼
              </button>
            </div>
          </div>

        </div>
      </div>

      <div className="clp-content">
        {loading ? (
          <div className="clp-loading">Loading course loads...</div>
        ) : error ? (
          <div className="clp-error">{error}</div>
        ) : data.length === 0 ? (
          <div className="clp-empty">No courses found for this selection.</div>
        ) : (
          <div style={{ width: '100%' }}>
            <div className="clp-summary-header" style={{ marginBottom: '14px', padding: '12px 16px', backgroundColor: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <strong>Completeness Summary: </strong>
                {data.length} Program(s) | {data.reduce((acc, p) => acc + p.years.length, 0)} Year(s) | {flatCourses.length} Total Course(s) | {totals.totalAllocated} Allocated Section(s) | {totals.totalNotAllocated} Pending Section(s)
              </div>
              <span className="clp-desktop-only" style={{ fontSize: '12px', color: '#64748b' }}>💡 Tip: Click and drag table with mouse in any direction, or use mouse wheel with Shift</span>
            </div>
            {isMobile ? (
              <div className="nm-card-list">
                {flatCourses.map((row, i) => (
                  <div key={i} className="nm-card">
                    <div className="nm-card-head">
                      <div className="nm-card-title-wrap">
                        <div className="nm-card-sub" style={{ marginBottom: '4px' }}>
                          <span className="nm-badge nm-badge-indigo">{row.courseCode}</span>
                          <span className="nm-badge nm-badge-slate">{row.program}</span>
                          <span className="nm-badge nm-badge-slate">Yr {toRoman(row.year)}</span>
                        </div>
                        <h4 className="nm-card-title">{row.courseName}</h4>
                      </div>
                      <span className={`nm-badge ${row.notAllocatedSections?.length ? 'nm-badge-amber' : 'nm-badge-green'}`}>
                        {row.notAllocatedSections?.length ? `${row.notAllocatedSections.length} pending` : 'Complete'}
                      </span>
                    </div>

                    <div className="nm-card-meta-row" style={{ flexDirection: 'column', gap: '6px' }}>
                      <div>
                        <span style={{ fontSize: '11px', fontWeight: 700, color: '#15803d', display: 'block', marginBottom: 4 }}>
                          Allocated ({row.allocatedSections?.length || 0})
                        </span>
                        {row.allocatedSections?.length > 0 ? (
                          <div className="clp-badge-wrap">
                            {row.allocatedSections.map(sec => (
                              <span key={sec} className="clp-sec-pill clp-sec-pill-allocated">{sec}</span>
                            ))}
                          </div>
                        ) : <span className="clp-empty-text">None</span>}
                      </div>
                      <div>
                        <span style={{ fontSize: '11px', fontWeight: 700, color: '#b45309', display: 'block', marginBottom: 4 }}>
                          Pending ({row.notAllocatedSections?.length || 0})
                        </span>
                        {row.notAllocatedSections?.length > 0 ? (
                          <div className="clp-badge-wrap">
                            {row.notAllocatedSections.map(sec => (
                              <span key={sec} className="clp-sec-pill clp-sec-pill-not-allocated">{sec}</span>
                            ))}
                          </div>
                        ) : <span className="clp-all-allocated-badge">All Allocated ✓</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
            <div
              ref={tableContainerRef}
              className="wl-table-container clp-table-scroll-container"
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseLeave}
              onWheel={handleWheel}
            >
              <table className="wl-table" style={{ whiteSpace: 'nowrap', width: '100%' }}>
                <thead style={{ position: 'sticky', top: 0, zIndex: 10, background: '#1e3a8a' }}>
                  <tr style={{ background: '#1e3a8a', color: '#ffffff' }}>
                    <th style={{ position: 'sticky', top: 0, background: '#1e3a8a', color: '#ffffff', zIndex: 11, padding: '12px 14px', fontSize: '12px', fontWeight: 700, letterSpacing: '0.05em' }}>PROGRAM</th>
                    <th style={{ position: 'sticky', top: 0, background: '#1e3a8a', color: '#ffffff', zIndex: 11, padding: '12px 14px', fontSize: '12px', fontWeight: 700, letterSpacing: '0.05em', textAlign: 'center' }}>SL. NO.</th>
                    <th style={{ position: 'sticky', top: 0, background: '#1e3a8a', color: '#ffffff', zIndex: 11, padding: '12px 14px', fontSize: '12px', fontWeight: 700, letterSpacing: '0.05em' }}>YEAR</th>
                    <th style={{ position: 'sticky', top: 0, background: '#1e3a8a', color: '#ffffff', zIndex: 11, padding: '12px 14px', fontSize: '12px', fontWeight: 700, letterSpacing: '0.05em' }}>SEM</th>
                    <th style={{ position: 'sticky', top: 0, background: '#1e3a8a', color: '#ffffff', zIndex: 11, padding: '12px 14px', fontSize: '12px', fontWeight: 700, letterSpacing: '0.05em' }}>COURSE NAME</th>
                    <th style={{ position: 'sticky', top: 0, background: '#1e3a8a', color: '#ffffff', zIndex: 11, padding: '12px 14px', fontSize: '12px', fontWeight: 700, letterSpacing: '0.05em' }}>COURSE CODE</th>
                    <th style={{ position: 'sticky', top: 0, background: '#1e3a8a', color: '#ffffff', zIndex: 11, padding: '12px 14px', fontSize: '12px', fontWeight: 700, letterSpacing: '0.05em' }}>SECTIONS ALLOCATED</th>
                    <th style={{ position: 'sticky', top: 0, background: '#1e3a8a', color: '#ffffff', zIndex: 11, padding: '12px 14px', fontSize: '12px', fontWeight: 700, letterSpacing: '0.05em' }}>SECTIONS NOT ALLOCATED</th>
                  </tr>
                </thead>
                <tbody>
                  {flatCourses.map((row, i) => (
                    <tr key={i} className={i % 2 === 0 ? 'wl-tr-even' : 'wl-tr-odd'}>
                      <td><span className="wl-badge-prog">{row.program}</span></td>
                      <td style={{ textAlign: 'center', fontWeight: 600, color: '#475569' }}>{i + 1}</td>
                      <td><span className="wl-year-pill">{toRoman(row.year)} Year</span></td>
                      <td>
                        <span className="clp-sem-pill">
                          {row.semester ? (row.semester.charAt(0).toUpperCase() + row.semester.slice(1).toLowerCase()) : (filters.semesterType ? (filters.semesterType.charAt(0).toUpperCase() + filters.semesterType.slice(1).toLowerCase()) : '—')}
                        </span>
                      </td>
                      <td style={{ fontWeight: 600, color: '#0f172a' }}>{row.courseName}</td>
                      <td><span className="wl-td-code">{row.courseCode}</span></td>
                      <td>
                        {row.allocatedSections && row.allocatedSections.length > 0 ? (
                          <div className="clp-badge-wrap">
                            {row.allocatedSections.map(sec => (
                              <span key={sec} className="clp-sec-pill clp-sec-pill-allocated" title={`Section ${sec} Allocated`}>
                                {sec}
                              </span>
                            ))}
                            <span className="clp-sec-count">({row.allocatedSections.length})</span>
                          </div>
                        ) : (
                          <span className="clp-empty-text">None</span>
                        )}
                      </td>
                      <td>
                        {row.notAllocatedSections && row.notAllocatedSections.length > 0 ? (
                          <div className="clp-badge-wrap">
                            {row.notAllocatedSections.map(sec => (
                              <span key={sec} className="clp-sec-pill clp-sec-pill-not-allocated" title={`Section ${sec} Not Allocated`}>
                                {sec}
                              </span>
                            ))}
                            <span className="clp-sec-count">({row.notAllocatedSections.length})</span>
                          </div>
                        ) : (
                          <span className="clp-all-allocated-badge">All Allocated ✓</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot style={{ position: 'sticky', bottom: 0, zIndex: 9, background: '#f8fafc', borderTop: '2px solid #cbd5e1' }}>
                  <tr style={{ fontWeight: 'bold', background: '#f8fafc', color: '#0f172a' }}>
                    <td style={{ padding: '12px 14px', fontSize: '13px', fontWeight: 800 }}>
                      TOTAL ({flatCourses.length} courses)
                    </td>
                    <td></td>
                    <td></td>
                    <td></td>
                    <td></td>
                    <td></td>
                    <td style={{ padding: '12px 14px' }}>
                      <span className="clp-sec-count" style={{ fontSize: '13px', fontWeight: 800, color: '#166534', background: '#dcfce7', padding: '4px 10px', borderRadius: '6px', border: '1px solid #86efac' }}>
                        {totals.totalAllocated} Allocated
                      </span>
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      {totals.totalNotAllocated > 0 ? (
                        <span className="clp-sec-count" style={{ fontSize: '13px', fontWeight: 800, color: '#991b1b', background: '#fee2e2', padding: '4px 10px', borderRadius: '6px', border: '1px solid #fca5a5' }}>
                          {totals.totalNotAllocated} Not Allocated
                        </span>
                      ) : (
                        <span className="clp-all-allocated-badge" style={{ fontSize: '13px', fontWeight: 800 }}>
                          All Allocated ✓
                        </span>
                      )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default CourseLoadsPage;
