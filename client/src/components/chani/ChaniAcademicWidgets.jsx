import React, { useState, useMemo } from 'react';
import { exportAsCSV } from '../../utils/exportUtils';

const PAGE_SIZE = 15;

const statusCls = (color = '', status = '') => {
  const c = String(color || '').toLowerCase();
  if (c === 'red' || /overload/i.test(status)) return 'chani-status-red';
  if (c === 'green' || /balanc|publish|allocated/i.test(status)) return 'chani-status-green';
  if (c === 'blue' || /under/i.test(status)) return 'chani-status-blue';
  if (c === 'amber' || /partial|pending|draft/i.test(status)) return 'chani-status-amber';
  return 'chani-status-grey';
};

const PaginationControls = ({ page, totalPages, onPage }) => {
  if (totalPages <= 1) return null;
  return (
    <div className="chani-pager">
      <button type="button" className="chani-mini-btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</button>
      <span>Page {page} / {totalPages}</span>
      <button type="button" className="chani-mini-btn" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
};

export const SectionMatchesWidget = ({ period, matches = [], onSelectSection }) => (
  <div className="chani-widget-card">
    <div className="chani-widget-head">
      <span className="chani-widget-title">Multiple Matching Sections ({matches.length})</span>
      {period?.label && <span className="chani-period-tag">{period.label}</span>}
    </div>
    <div className="chani-match-list">
      {matches.map((m, idx) => (
        <button
          key={`${m.program}_${m.studentYear}_${m.section}_${idx}`}
          type="button"
          className="chani-match-card"
          onClick={() => onSelectSection?.(m)}
        >
          <div className="chani-match-avatar">{m.studentYear}</div>
          <div className="chani-match-main">
            <div className="chani-match-name">{m.program} · Year {m.studentYear} · Section {m.section}</div>
            <div className="chani-match-sub">
              <span>Dept: {m.department}</span>
              <span>{m.allocationCount || 0} allocations</span>
              <span>{m.assignedFacultyCount || 0} faculty</span>
            </div>
          </div>
          <div className="chani-match-right">
            <span className="chani-badge chani-status-blue">Select</span>
          </div>
        </button>
      ))}
    </div>
  </div>
);

export const SectionDetailsWidget = ({ data, onSelectFaculty, onNavigateRoute }) => {
  const [search, setSearch] = useState('');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(1);

  const allocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (data?.allocations || []).filter(r =>
      !q ||
      String(r.courseCode).toLowerCase().includes(q) ||
      String(r.courseName).toLowerCase().includes(q) ||
      String(r.facultyName).toLowerCase().includes(q) ||
      String(r.empId).toLowerCase().includes(q)
    );
    return [...list].sort((a, b) => sortAsc
      ? String(a.courseCode).localeCompare(String(b.courseCode))
      : String(b.courseCode).localeCompare(String(a.courseCode))
    );
  }, [data?.allocations, search, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(allocs.length / PAGE_SIZE));
  const paged = allocs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  if (!data) return null;

  const handleExport = () => {
    exportAsCSV({
      fileName: `section_${data.program}_${data.studentYear}_${data.sectionName}`,
      columns: [
        { header: 'Course Code', key: 'courseCode' },
        { header: 'Course Name', key: 'courseName' },
        { header: 'Faculty Name', key: 'facultyName' },
        { header: 'Employee ID', key: 'empId' },
        { header: 'Section', key: 'section' },
        { header: 'Theory Hours', key: 'theoryHours' },
        { header: 'Lab Hours', key: 'labHours' },
        { header: 'Total Hours', key: 'totalHours' },
        { header: 'Status', key: 'status' },
      ],
      rows: allocs,
    });
  };

  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">
          {data.program} Year {data.studentYear} · Section {data.sectionName}
        </span>
        <div className="chani-head-right">
          {data.period?.label && <span className="chani-period-tag">{data.period.label}</span>}
          {allocs.length > 0 && (
            <button type="button" className="chani-mini-btn" onClick={handleExport}>Export CSV</button>
          )}
        </div>
      </div>

      <div className="chani-kpi-grid">
        <div className="chani-kpi"><span>Courses</span><strong>{data.allocatedCoursesCount}/{data.totalCourses}</strong></div>
        <div className="chani-kpi"><span>Faculty</span><strong>{data.assignedFacultyCount}</strong></div>
        <div className="chani-kpi"><span>Weekly Load</span><strong>{data.totalWeeklyWorkload}h</strong></div>
        <div className="chani-kpi"><span>Unallocated</span><strong>{data.unallocatedCoursesCount}</strong></div>
      </div>

      <div className="chani-sub-meta">
        Dept: <strong>{data.department}</strong>{data.sectionId ? ` · ID: ${data.sectionId}` : ''} · Theory {data.theoryHours}h · Tutorial {data.tutorialHours}h · Lab {data.labHours}h
      </div>

      {data.allocations?.length > 5 && (
        <div className="chani-toolbar">
          <input
            type="text"
            className="chani-mini-input"
            placeholder="Filter course or faculty…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
          <button type="button" className="chani-mini-btn" onClick={() => setSortAsc(s => !s)}>
            Sort {sortAsc ? '↑' : '↓'}
          </button>
        </div>
      )}

      {paged.length === 0 ? (
        <div className="chani-empty-box">No course allocations found for this section filter.</div>
      ) : (
        <div className="chani-table-scroll">
          <table className="chani-table">
            <thead>
              <tr>
                <th>Course Code</th>
                <th>Course Name</th>
                <th>Faculty Name</th>
                <th>Emp ID</th>
                <th>Section</th>
                <th>Theory</th>
                <th>Lab</th>
                <th>Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {paged.map((r) => (
                <tr key={r.id} className="chani-row-clickable" onClick={() => onSelectFaculty?.(r.empId)}>
                  <td className="chani-mono">{r.courseCode}</td>
                  <td>{r.courseName}</td>
                  <td>{r.facultyName}</td>
                  <td className="chani-mono">{r.empId}</td>
                  <td>{r.section}</td>
                  <td>{r.theoryHours}h</td>
                  <td>{r.labHours}h</td>
                  <td><strong>{r.totalHours}h</strong></td>
                  <td><span className={`chani-badge ${statusCls('', r.status)}`}>{r.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PaginationControls page={page} totalPages={totalPages} onPage={setPage} />

      {(data.assignedFaculty || []).length > 0 && (
        <div className="chani-sub-block">
          <div className="chani-sub-title">Assigned Faculty Overall Workload &amp; Remaining Capacity</div>
          <div className="chani-table-scroll">
            <table className="chani-table">
              <thead>
                <tr><th>Emp ID</th><th>Faculty Name</th><th>Target</th><th>Assigned</th><th>Remaining</th><th>Status</th></tr>
              </thead>
              <tbody>
                {data.assignedFaculty.map((f) => (
                  <tr key={f.empId} className="chani-row-clickable" onClick={() => onSelectFaculty?.(f.empId)}>
                    <td className="chani-mono">{f.empId}</td>
                    <td>{f.name}</td>
                    <td>{f.targetCapacity}h</td>
                    <td><strong>{f.assignedHours}h</strong></td>
                    <td>{f.remainingHours}h</td>
                    <td><span className={`chani-badge ${statusCls(f.statusColor, f.status)}`}>{f.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(data.unallocatedCourses || []).length > 0 && (
        <div className="chani-sub-block">
          <div className="chani-sub-title">Unallocated Courses ({data.unallocatedCourses.length})</div>
          <div className="chani-ltp-row">
            {data.unallocatedCourses.slice(0, 12).map(c => (
              <span key={c.courseId} className="chani-chip"><strong>{c.subjectCode}</strong> {c.subjectName}</span>
            ))}
          </div>
        </div>
      )}

      {onNavigateRoute && (
        <div className="chani-action-row">
          <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/allocation')}>View Allocation Matrix</button>
          <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/sections')}>Manage Sections</button>
        </div>
      )}
    </div>
  );
};

export const SectionComparisonWidget = ({ data }) => {
  if (!data?.sectionA || !data?.sectionB) return null;
  const a = data.sectionA;
  const b = data.sectionB;
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">Section Comparison · {a.program} Year {a.studentYear}</span>
        {data.period?.label && <span className="chani-period-tag">{data.period.label}</span>}
      </div>
      <div className="chani-table-scroll">
        <table className="chani-table">
          <thead>
            <tr><th>Metric</th><th>Section {a.sectionName}</th><th>Section {b.sectionName}</th></tr>
          </thead>
          <tbody>
            <tr><td>Allocated Courses</td><td>{a.allocatedCoursesCount} / {a.totalCourses}</td><td>{b.allocatedCoursesCount} / {b.totalCourses}</td></tr>
            <tr><td>Assigned Faculty</td><td>{a.assignedFacultyCount}</td><td>{b.assignedFacultyCount}</td></tr>
            <tr><td>Theory / Lab / Tut</td><td>{a.theoryHours}h / {a.labHours}h / {a.tutorialHours}h</td><td>{b.theoryHours}h / {b.labHours}h / {b.tutorialHours}h</td></tr>
            <tr><td>Total Weekly Load</td><td><strong>{a.totalWeeklyWorkload}h</strong></td><td><strong>{b.totalWeeklyWorkload}h</strong></td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const ProgramsOverviewWidget = ({ data, onNavigateRoute }) => {
  const progs = data?.programs || [];
  if (!progs.length) return <div className="chani-empty-box">No programs configured in this academic period.</div>;

  const handleExport = () => {
    const flatRows = [];
    progs.forEach(p => {
      (p.yearBreakdown || []).forEach(y => {
        flatRows.push({
          program: p.program,
          studentYear: y.studentYear,
          sections: y.sectionsCount,
          courses: y.coursesCount,
          allocated: y.allocatedCoursesCount,
          pending: y.pendingCoursesCount,
          faculty: y.assignedFacultyCount,
          workload: y.workloadHours,
        });
      });
    });
    exportAsCSV({
      fileName: 'program_workload_summary',
      columns: [
        { header: 'Program', key: 'program' },
        { header: 'Student Year', key: 'studentYear' },
        { header: 'Sections', key: 'sections' },
        { header: 'Courses', key: 'courses' },
        { header: 'Allocated Courses', key: 'allocated' },
        { header: 'Pending Courses', key: 'pending' },
        { header: 'Assigned Faculty', key: 'faculty' },
        { header: 'Workload Hours', key: 'workload' },
      ],
      rows: flatRows,
    });
  };

  return (
    <div className="chani-widgets-stack">
      {progs.map((p) => (
        <div key={p.program} className="chani-widget-card">
          <div className="chani-widget-head">
            <span className="chani-widget-title">Program: {p.program}</span>
            <div className="chani-head-right">
              {data.period?.label && <span className="chani-period-tag">{data.period.label}</span>}
              <button type="button" className="chani-mini-btn" onClick={handleExport}>Export CSV</button>
            </div>
          </div>

          <div className="chani-kpi-grid">
            <div className="chani-kpi"><span>Sections</span><strong>{p.totalSections}</strong></div>
            <div className="chani-kpi"><span>Courses</span><strong>{p.totalCourses}</strong></div>
            <div className="chani-kpi"><span>Faculty</span><strong>{p.assignedFacultyCount}</strong></div>
            <div className="chani-kpi"><span>Workload</span><strong>{p.totalAllocatedWorkload}h</strong></div>
          </div>

          <div className="chani-table-scroll">
            <table className="chani-table">
              <thead>
                <tr>
                  <th>Student Year</th>
                  <th>Sections</th>
                  <th>Courses</th>
                  <th>Allocated</th>
                  <th>Pending</th>
                  <th>Faculty</th>
                  <th>Workload</th>
                </tr>
              </thead>
              <tbody>
                {(p.yearBreakdown || []).map((y) => (
                  <tr key={y.studentYear}>
                    <td><strong>{y.studentYear}</strong></td>
                    <td>{y.sectionsCount}</td>
                    <td>{y.coursesCount}</td>
                    <td>{y.allocatedCoursesCount}</td>
                    <td>{y.pendingCoursesCount}</td>
                    <td>{y.assignedFacultyCount}</td>
                    <td><strong>{y.workloadHours}h</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {onNavigateRoute && (
            <div className="chani-action-row">
              <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/courses')}>Manage Courses</button>
              <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/course-loads')}>Course Loads</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

export const YearDetailsWidget = ({ data, onSelectFaculty }) => {
  const [tab, setTab] = useState('courses');
  const [page, setPage] = useState(1);

  if (!data) return null;
  const activeRows = tab === 'courses' ? (data.coursesOffered || []) : tab === 'faculty' ? (data.assignedFaculty || []) : (data.allocations || []);
  const totalPages = Math.max(1, Math.ceil(activeRows.length / PAGE_SIZE));
  const paged = activeRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">{data.program} · Student Year {data.studentYear}</span>
        {data.period?.label && <span className="chani-period-tag">{data.period.label}</span>}
      </div>

      <div className="chani-kpi-grid">
        <div className="chani-kpi"><span>Sections</span><strong>{data.totalSections}</strong></div>
        <div className="chani-kpi"><span>Courses</span><strong>{data.totalCourses}</strong></div>
        <div className="chani-kpi"><span>Faculty</span><strong>{data.assignedFacultyCount}</strong></div>
        <div className="chani-kpi"><span>Weekly Load</span><strong>{data.workloadSummary?.totalWeeklyWorkload || 0}h</strong></div>
      </div>

      <div className="chani-ltp-row" style={{ marginBottom: 8 }}>
        <span>Sections: <strong>{(data.sections || []).join(', ') || 'None'}</strong></span>
        <span>Unallocated: <strong>{data.unallocatedCoursesCount}</strong></span>
      </div>

      <div className="chani-tab-row">
        <button type="button" className={`chani-tab-btn ${tab === 'courses' ? 'active' : ''}`} onClick={() => { setTab('courses'); setPage(1); }}>
          Courses ({data.totalCourses})
        </button>
        <button type="button" className={`chani-tab-btn ${tab === 'faculty' ? 'active' : ''}`} onClick={() => { setTab('faculty'); setPage(1); }}>
          Faculty ({data.assignedFacultyCount})
        </button>
        <button type="button" className={`chani-tab-btn ${tab === 'allocs' ? 'active' : ''}`} onClick={() => { setTab('allocs'); setPage(1); }}>
          Allocations ({(data.allocations || []).length})
        </button>
      </div>

      <div className="chani-table-scroll">
        {tab === 'courses' && (
          <table className="chani-table">
            <thead><tr><th>Code</th><th>Course Name</th><th>Type</th><th>L-T-P</th><th>Status</th></tr></thead>
            <tbody>
              {paged.map(c => (
                <tr key={c.courseId}>
                  <td className="chani-mono">{c.subjectCode}</td>
                  <td>{c.subjectName}</td>
                  <td>{c.courseType}</td>
                  <td>{c.L}-{c.T}-{c.P}</td>
                  <td><span className={`chani-badge ${c.isAllocated ? 'chani-status-green' : 'chani-status-amber'}`}>{c.isAllocated ? 'Allocated' : 'Pending'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'faculty' && (
          <table className="chani-table">
            <thead><tr><th>Emp ID</th><th>Faculty Name</th><th>Target</th><th>Assigned</th><th>Remaining</th><th>Status</th></tr></thead>
            <tbody>
              {paged.map(f => (
                <tr key={f.empId} className="chani-row-clickable" onClick={() => onSelectFaculty?.(f.empId)}>
                  <td className="chani-mono">{f.empId}</td>
                  <td>{f.name}</td>
                  <td>{f.targetCapacity}h</td>
                  <td><strong>{f.assignedHours}h</strong></td>
                  <td>{f.remainingHours}h</td>
                  <td><span className={`chani-badge ${statusCls(f.statusColor, f.status)}`}>{f.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'allocs' && (
          <table className="chani-table">
            <thead><tr><th>Code</th><th>Course</th><th>Sec</th><th>Faculty</th><th>Total</th></tr></thead>
            <tbody>
              {paged.map(a => (
                <tr key={a.id} className="chani-row-clickable" onClick={() => onSelectFaculty?.(a.empId)}>
                  <td className="chani-mono">{a.courseCode}</td>
                  <td>{a.courseName}</td>
                  <td>{a.section}</td>
                  <td>{a.facultyName} ({a.empId})</td>
                  <td><strong>{a.totalHours}h</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <PaginationControls page={page} totalPages={totalPages} onPage={setPage} />
    </div>
  );
};

export const CourseCatalogWidget = ({ title, data, onSelectFaculty }) => {
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [page, setPage] = useState(1);

  const courses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.courses || []).filter(c =>
      !q ||
      String(c.subjectCode).toLowerCase().includes(q) ||
      String(c.subjectName).toLowerCase().includes(q) ||
      String(c.courseType).toLowerCase().includes(q)
    );
  }, [data?.courses, search]);

  const totalPages = Math.max(1, Math.ceil(courses.length / PAGE_SIZE));
  const paged = courses.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const handleExport = () => {
    exportAsCSV({
      fileName: 'chani_courses_report',
      columns: [
        { header: 'Course Code', key: 'subjectCode' },
        { header: 'Course Name', key: 'subjectName' },
        { header: 'Course Type', key: 'courseType' },
        { header: 'Program', key: 'program' },
        { header: 'Student Year', key: 'studentYear' },
        { header: 'L', key: 'theoryHours' },
        { header: 'T', key: 'tutorialHours' },
        { header: 'P', key: 'labHours' },
        { header: 'C', key: 'credits' },
        { header: 'Faculty Count', key: 'uniqueFacultyCount' },
        { header: 'Generated Load', key: 'totalGeneratedWorkload' },
        { header: 'Status', key: 'allocationStatus' },
      ],
      rows: courses,
    });
  };

  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">{title || `Courses (${courses.length})`}</span>
        <div className="chani-head-right">
          {data?.period?.label && <span className="chani-period-tag">{data.period.label}</span>}
          {courses.length > 0 && <button type="button" className="chani-mini-btn" onClick={handleExport}>Export CSV</button>}
        </div>
      </div>

      {(data?.courses || []).length > 4 && (
        <div className="chani-toolbar">
          <input
            type="text"
            className="chani-mini-input"
            placeholder="Filter courses…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
        </div>
      )}

      {paged.length === 0 ? (
        <div className="chani-empty-box">No courses matched this criteria.</div>
      ) : (
        <div className="chani-table-scroll">
          <table className="chani-table">
            <thead>
              <tr><th>Code</th><th>Course</th><th>Prog/Yr</th><th>L-T-P-C</th><th>Faculty</th><th>Load</th><th>Status</th></tr>
            </thead>
            <tbody>
              {paged.map((c) => {
                const isOpen = expandedId === c.courseId;
                return (
                  <React.Fragment key={c.courseId}>
                    <tr className="chani-row-clickable" onClick={() => setExpandedId(isOpen ? null : c.courseId)}>
                      <td className="chani-mono">{c.subjectCode}</td>
                      <td>{c.subjectName}</td>
                      <td>{c.program} {c.studentYear}</td>
                      <td>{c.theoryHours}-{c.tutorialHours}-{c.labHours}-{c.credits}</td>
                      <td>{c.uniqueFacultyCount}</td>
                      <td><strong>{c.totalGeneratedWorkload}h</strong></td>
                      <td><span className={`chani-badge ${statusCls('', c.allocationStatus)}`}>{c.allocationStatus}</span></td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={7} className="chani-expand-cell">
                          <div><strong>Applicable Sections:</strong> {(c.applicableSections || []).join(', ') || 'None'}</div>
                          {c.planning && (
                            <div><strong>Workload Plan:</strong> Sections: {c.planning.noOfSections} · T&amp;P Batches: {c.planning.tpBatches} · Strength: {c.planning.studentStrength}</div>
                          )}
                          {(c.assignedFaculty || []).length === 0 ? (
                            <div className="chani-muted-txt">No faculty allocated to this course yet.</div>
                          ) : (
                            <div className="chani-expand-fac-list">
                              {c.assignedFaculty.map((a, idx) => (
                                <button
                                  key={`${a.empId}_${a.section}_${idx}`}
                                  type="button"
                                  className="chani-link-btn"
                                  onClick={() => onSelectFaculty?.(a.empId)}
                                >
                                  Sec {a.section}: {a.empName} ({a.empId} · {a.facultyRole} · {a.totalHours}h)
                                </button>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <PaginationControls page={page} totalPages={totalPages} onPage={setPage} />
    </div>
  );
};

export const FacultyCapacityTableWidget = ({ title, period, faculty = [], onSelectFaculty }) => {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState('remainingHours');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = faculty.filter(f =>
      !q || String(f.name).toLowerCase().includes(q) || String(f.empId).toLowerCase().includes(q) || String(f.designation).toLowerCase().includes(q)
    );
    return [...list].sort((a, b) => sortKey === 'remainingHours' ? b.remainingHours - a.remainingHours : b.assignedHours - a.assignedHours);
  }, [faculty, search, sortKey]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const handleExport = () => {
    exportAsCSV({
      fileName: 'chani_faculty_capacity',
      columns: [
        { header: 'Employee ID', key: 'empId' },
        { header: 'Faculty Name', key: 'name' },
        { header: 'Target Hours', key: 'targetCapacity' },
        { header: 'Assigned Hours', key: 'assignedHours' },
        { header: 'Remaining Hours', key: 'remainingHours' },
        { header: 'Status', key: 'status' },
      ],
      rows: filtered,
    });
  };

  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">{title}</span>
        <div className="chani-head-right">
          {period?.label && <span className="chani-period-tag">{period.label}</span>}
          {filtered.length > 0 && <button type="button" className="chani-mini-btn" onClick={handleExport}>Export CSV</button>}
        </div>
      </div>

      {faculty.length > 4 && (
        <div className="chani-toolbar">
          <input type="text" className="chani-mini-input" placeholder="Search faculty…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          <button type="button" className="chani-mini-btn" onClick={() => setSortKey(k => k === 'remainingHours' ? 'assignedHours' : 'remainingHours')}>
            Sort: {sortKey === 'remainingHours' ? 'Remaining' : 'Assigned'}
          </button>
        </div>
      )}

      {paged.length === 0 ? (
        <div className="chani-empty-box">No faculty matched this filter.</div>
      ) : (
        <div className="chani-table-scroll">
          <table className="chani-table">
            <thead>
              <tr><th>Employee ID</th><th>Faculty Name</th><th>Target Hours</th><th>Assigned Hours</th><th>Remaining Hours</th><th>Status</th></tr>
            </thead>
            <tbody>
              {paged.map((f) => (
                <tr key={f.empId} className="chani-row-clickable" onClick={() => onSelectFaculty?.(f.empId)}>
                  <td className="chani-mono">{f.empId}</td>
                  <td>{f.name}</td>
                  <td>{f.targetCapacity}h</td>
                  <td><strong>{f.assignedHours}h</strong></td>
                  <td>{f.remainingHours}h</td>
                  <td><span className={`chani-badge ${statusCls(f.statusColor, f.status)}`}>{f.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PaginationControls page={page} totalPages={totalPages} onPage={setPage} />
    </div>
  );
};

export const FacultyRecommendationsWidget = ({ data, onSelectFaculty }) => {
  if (!data) return null;
  const recs = data.recommendations || [];
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">
          Suggested Faculty{data.course ? ` · ${data.course.subjectCode} (${data.course.requiredHours}h)` : ''}
        </span>
        <span className="chani-badge chani-status-amber">Suggestion Only</span>
      </div>
      <div className="chani-sub-meta">{data.notice}</div>
      {recs.length === 0 ? (
        <div className="chani-empty-box">No eligible faculty currently have sufficient remaining capacity.</div>
      ) : (
        <div className="chani-match-list">
          {recs.map((r) => (
            <button key={r.empId} type="button" className="chani-match-card" onClick={() => onSelectFaculty?.(r.empId)}>
              <div className="chani-match-main">
                <div className="chani-match-name">{r.name} ({r.empId})</div>
                <div className="chani-match-sub">
                  <span>{r.designation}</span>
                  <span>{(r.reasons || []).join(' · ')}</span>
                </div>
              </div>
              <div className="chani-match-right">
                <div className="chani-match-hrs">{r.remainingHours}h free</div>
                <span className={`chani-badge ${statusCls(r.statusColor, r.status)}`}>{r.assignedHours}/{r.targetCapacity}h</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const AcademicYearDetailsWidget = ({ data }) => {
  if (!data) return null;
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">Academic Year Summary · {data.academicYear}</span>
        <span className={`chani-badge ${data.isCurrentYear ? 'chani-status-green' : 'chani-status-grey'}`}>{data.yearStatus}</span>
      </div>
      <div className="chani-table-scroll">
        <table className="chani-table">
          <thead><tr><th>Metric</th><th>ODD</th><th>EVEN</th></tr></thead>
          <tbody>
            <tr><td>Faculty</td><td>{data.odd?.facultyCount ?? '—'}</td><td>{data.even?.facultyCount ?? '—'}</td></tr>
            <tr><td>Programs / Sections</td><td>{data.odd ? `${data.odd.programCount} / ${data.odd.sectionCount}` : '—'}</td><td>{data.even ? `${data.even.programCount} / ${data.even.sectionCount}` : '—'}</td></tr>
            <tr><td>Courses (Alloc/Total)</td><td>{data.odd ? `${data.odd.allocatedCourseCount}/${data.odd.courseCount}` : '—'}</td><td>{data.even ? `${data.even.allocatedCourseCount}/${data.even.courseCount}` : '—'}</td></tr>
            <tr><td>Workload (Assigned/Target)</td><td>{data.odd ? `${data.odd.totalAssignedHours}h / ${data.odd.totalTargetHours}h` : '—'}</td><td>{data.even ? `${data.even.totalAssignedHours}h / ${data.even.totalTargetHours}h` : '—'}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const AcademicYearComparisonWidget = ({ data }) => {
  if (!data?.summaryA || !data?.summaryB) return null;
  const { summaryA: a, summaryB: b, facultyDiff, introducedCourses } = data;
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">{a.academicYear} vs {b.academicYear} ({a.semester})</span>
      </div>
      <div className="chani-table-scroll">
        <table className="chani-table">
          <thead><tr><th>Metric</th><th>{a.academicYear}</th><th>{b.academicYear}</th></tr></thead>
          <tbody>
            <tr><td>Faculty Count</td><td>{a.facultyCount}</td><td>{b.facultyCount}</td></tr>
            <tr><td>Courses (Alloc/Total)</td><td>{a.allocatedCourseCount}/{a.courseCount}</td><td>{b.allocatedCourseCount}/{b.courseCount}</td></tr>
            <tr><td>Assigned / Target</td><td>{a.totalAssignedHours}h / {a.totalTargetHours}h</td><td>{b.totalAssignedHours}h / {b.totalTargetHours}h</td></tr>
            <tr><td>Utilization</td><td>{a.utilizationPercent}%</td><td>{b.utilizationPercent}%</td></tr>
          </tbody>
        </table>
      </div>
      {facultyDiff && (
        <div className="chani-sub-meta" style={{ marginTop: 8 }}>
          Faculty Diff: <strong>+{facultyDiff.addedCount} added</strong> · <strong>-{facultyDiff.removedCount} removed</strong> · <strong>{facultyDiff.changedCount} designation/capacity updates</strong>
        </div>
      )}
      {introducedCourses?.length > 0 && (
        <div className="chani-sub-block">
          <div className="chani-sub-title">Courses Introduced in {b.academicYear} ({introducedCourses.length})</div>
          <div className="chani-ltp-row">
            {introducedCourses.slice(0, 12).map(c => (
              <span key={c.courseId} className="chani-chip"><strong>{c.subjectCode}</strong> {c.subjectName}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
