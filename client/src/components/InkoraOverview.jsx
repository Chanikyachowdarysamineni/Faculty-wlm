import React from 'react';

const MiniBarChartSvg = ({ bars = [38, 52, 68, 44, 78, 58, 88, 62, 50, 74, 42] }) => {
  const peakIdx = bars.reduce((best, v, idx, arr) => (v > arr[best] ? idx : best), 0);
  return (
    <svg viewBox="0 0 132 34" className="ik-mini-svg" aria-hidden="true">
      {bars.map((val, i) => {
        const h = Math.max(5, Math.round((val / 100) * 28));
        const x = i * 12 + 2;
        const y = 32 - h;
        const isHighlight = i === peakIdx;
        return (
          <rect
            key={i}
            x={x}
            y={y}
            width="5"
            height={h}
            rx="2.5"
            fill={isHighlight ? '#84cc16' : '#cbd5e1'}
          />
        );
      })}
    </svg>
  );
};

const MiniAreaSparkSvg = () => (
  <svg viewBox="0 0 140 36" className="ik-mini-svg" aria-hidden="true">
    <defs>
      <linearGradient id="ikSparkFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#2557d6" stopOpacity="0.18" />
        <stop offset="100%" stopColor="#2557d6" stopOpacity="0.01" />
      </linearGradient>
    </defs>
    <path
      d="M2,30 C20,27 30,17 44,19 C58,20 66,27 80,23 C94,19 104,10 118,12 C127,14 133,9 138,5 L138,35 L2,35 Z"
      fill="url(#ikSparkFill)"
    />
    <path
      d="M2,30 C20,27 30,17 44,19 C58,20 66,27 80,23 C94,19 104,10 118,12 C127,14 133,9 138,5"
      fill="none"
      stroke="#1e293b"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
);

export const InkoraAdminOverview = ({
  totalCapacity = 0,
  totalAllocated = 0,
  remainingCapacity = 0,
  avgUtilPct = 0,
  totalFaculty = 0,
  overloadedCount = 0,
  pendingCount = 0,
  perfectCount = 0,
  expandedCard = null,
  onToggleExpand,
  rawDesignations = [],
  displayedDesignations = [],
  desigTab = 'ALL',
  onChangeDesigTab,
  taDesignationsCount = 0,
  facultyDesignationsCount = 0,
  onOpenDesignation,
  onNavigate,
  onRetrySync,
  syncText = '',
  loading = false,
}) => {
  return (
    <div className="ik-overview">
      {/* Compact sync status strip (replaces large segmented strip card cleanly) */}
      {syncText && (
        <div className="ik-sync-bar-mini">
          <span className="ik-strip-sync">{syncText}</span>
          {onRetrySync && (
            <button type="button" className="ik-inline-sync-btn" onClick={onRetrySync}>
              {loading ? 'Syncing…' : '↻ Sync'}
            </button>
          )}
        </div>
      )}

      {/* ── Compressed 2-Column Inkora Bento Grid ── */}
      <div className="ik-bento-grid">
        <div className="ik-bento-card ik-bento-tall">
          <div className="ik-bento-label">Total capacity</div>
          <div className="ik-bento-big">{totalCapacity}h</div>
          <div className="ik-bento-sub">{remainingCapacity}h remaining</div>
          <div className="ik-bento-viz">
            <MiniBarChartSvg />
          </div>
        </div>

        <div className="ik-bento-card ik-bento-tall">
          <div className="ik-bento-label">Allocated load</div>
          <div className="ik-bento-big">{totalAllocated}h</div>
          <div className="ik-bento-sub">{avgUtilPct}% utilized</div>
          <div className="ik-bento-viz">
            <MiniAreaSparkSvg />
          </div>
        </div>
      </div>

      {/* ── Single-Row 4 Faculty Status Cards (Total / Overloaded / Pending / Perfect) ── */}
      <div className="ik-status-row-4" aria-label="Faculty allocation summary">
        <button
          type="button"
          className="ik-mini-stat-card is-tone-indigo"
          onClick={() => onNavigate && onNavigate('/faculty')}
          title="Total Faculty"
        >
          <span className="ik-mini-accent-bar" aria-hidden="true" />
          <div className="ik-mini-stat-val">{totalFaculty}</div>
          <div className="ik-mini-stat-lbl">Total</div>
        </button>

        <button
          type="button"
          className={`ik-mini-stat-card is-tone-red${expandedCard === 'overloaded' ? ' is-selected' : ''}`}
          onClick={() => onToggleExpand && onToggleExpand('overloaded')}
          title="Overloaded Faculty"
        >
          <span className="ik-mini-accent-bar" aria-hidden="true" />
          <div className="ik-mini-stat-val">{overloadedCount}</div>
          <div className="ik-mini-stat-lbl">Overload</div>
        </button>

        <button
          type="button"
          className={`ik-mini-stat-card is-tone-amber${expandedCard === 'pending' ? ' is-selected' : ''}`}
          onClick={() => onToggleExpand && onToggleExpand('pending')}
          title="Pending Faculty"
        >
          <span className="ik-mini-accent-bar" aria-hidden="true" />
          <div className="ik-mini-stat-val">{pendingCount}</div>
          <div className="ik-mini-stat-lbl">Pending</div>
        </button>

        <button
          type="button"
          className={`ik-mini-stat-card is-tone-green${expandedCard === 'perfect' ? ' is-selected' : ''}`}
          onClick={() => onToggleExpand && onToggleExpand('perfect')}
          title="Perfectly Assigned Faculty"
        >
          <span className="ik-mini-accent-bar" aria-hidden="true" />
          <div className="ik-mini-stat-val">{perfectCount}</div>
          <div className="ik-mini-stat-lbl">Perfect</div>
        </button>
      </div>

      {/* ── Quick Planning & Course Loads Row ── */}
      <div className="ik-bento-grid">
        <button
          type="button"
          className="ik-bento-card ik-bento-compact"
          onClick={() => onNavigate && onNavigate('/course-wise-workload')}
        >
          <div className="ik-dot-label">
            <span className="ik-status-dot is-cobalt" />
            <span>Course Plan</span>
          </div>
          <div className="ik-compact-stack">
            <span className="ik-compact-link">Open ›</span>
            <span className="ik-compact-sub">L·T·P Summary</span>
          </div>
        </button>

        <button
          type="button"
          className="ik-bento-card ik-bento-compact"
          onClick={() => onNavigate && onNavigate('/course-loads')}
        >
          <div className="ik-dot-label">
            <span className="ik-status-dot is-indigo" />
            <span>Course Loads</span>
          </div>
          <div className="ik-compact-stack">
            <span className="ik-compact-link">View ›</span>
            <span className="ik-compact-sub">Section loads</span>
          </div>
        </button>
      </div>

      {/* ── Section Header + Filter Pills ── */}
      <div className="ik-section-head">
        <h2 className="ik-section-title">Designations</h2>
        <button
          type="button"
          className="ik-view-all-link"
          onClick={() => onToggleExpand && onToggleExpand('perfect')}
        >
          {expandedCard === 'perfect' ? 'Hide target' : `At target (${perfectCount})`}
        </button>
      </div>

      <div className="ik-pill-tabs" role="tablist" aria-label="Filter designations">
        <button
          type="button"
          className={`ik-pill-tab${desigTab === 'ALL' ? ' active' : ''}`}
          onClick={() => onChangeDesigTab && onChangeDesigTab('ALL')}
        >
          All ({rawDesignations.length})
        </button>
        <button
          type="button"
          className={`ik-pill-tab${desigTab === 'FACULTY' ? ' active' : ''}`}
          onClick={() => onChangeDesigTab && onChangeDesigTab('FACULTY')}
        >
          Faculty ({facultyDesignationsCount})
        </button>
        <button
          type="button"
          className={`ik-pill-tab${desigTab === 'TA' ? ' active' : ''}`}
          onClick={() => onChangeDesigTab && onChangeDesigTab('TA')}
        >
          TA &amp; Inst ({taDesignationsCount})
        </button>
      </div>

      {/* ── Grouped White Rounded List Card ── */}
      <div className="ik-grouped-card">
        {loading ? (
          <div className="ik-grouped-empty">Loading designations...</div>
        ) : displayedDesignations.length === 0 ? (
          <div className="ik-grouped-empty">No designations in this filter.</div>
        ) : (
          displayedDesignations.map((item) => {
            const name = item.designation || item.name || '';
            const dId = item.id || item.designationId || item._id;
            const allocHrs = Number(item.totalAllocated ?? 0);
            const capHrs = Number(item.totalCapacity ?? 0);
            const remHrs = Number(item.remainingCapacity ?? 0);
            const isOver = remHrs < 0 || item.isOverloaded;
            const utilPct = capHrs > 0 ? Math.min(100, Math.round((allocHrs / capHrs) * 100)) : 0;

            return (
              <button
                key={dId || name}
                type="button"
                className="ik-grouped-row"
                onClick={() => dId && onOpenDesignation && onOpenDesignation(dId)}
              >
                <span className={`ik-row-icon-box${isOver ? ' is-warn' : ''}`}>
                  <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
                    fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                    <circle cx="9" cy="7" r="4" />
                    <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                  </svg>
                </span>
                <span className="ik-row-center">
                  <span className="ik-row-title">{name}</span>
                  <span className="ik-row-sub">
                    <span className={`ik-mini-dot${isOver ? ' is-orange' : ' is-green'}`} />
                    {allocHrs}h / {capHrs}h ({utilPct}%)
                  </span>
                </span>
                <span className="ik-row-right">
                  <span className="ik-row-amount">{item.count}</span>
                  <span className={`ik-row-cap${isOver ? ' is-warn' : ''}`}>
                    {isOver ? `Over ${Math.abs(remHrs)}h` : `${remHrs}h left`}
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};

export const InkoraFacultyOverview = ({
  user = {},
  myAssignedCourseCount = 0,
  liveCoursesCount = 0,
  submissionsCount = 0,
  mySubmission = null,
  formEnabled = false,
  editEnabled = false,
  selectedAcademicYear = '',
  selectedSemester = '',
  onNavigateTab,
  onNavigatePath,
  onRetrySync,
  syncText = '',
}) => {
  return (
    <div className="ik-overview">
      {/* ── Compact Faculty Identity Strip ── */}
      <section className="ik-strip-card ik-strip-compact">
        <div className="ik-fac-hero-row">
          <div style={{ minWidth: 0 }}>
            <div className="ik-fac-name">{user?.name || 'Faculty Member'}</div>
            <div className="ik-fac-meta">
              ID: {user?.id || user?.empId || '—'} · {selectedAcademicYear || 'Current'} ({selectedSemester || 'ODD'})
            </div>
          </div>
          {onRetrySync && (
            <button type="button" className="ik-inline-sync-btn" onClick={onRetrySync}>
              ↻ Sync
            </button>
          )}
        </div>
        {syncText && <div className="ik-strip-sync" style={{ marginTop: 4 }}>{syncText}</div>}
      </section>

      {/* ── Compressed 2-Column Bento Cards ── */}
      <div className="ik-bento-grid">
        <button
          type="button"
          className="ik-bento-card ik-bento-tall"
          onClick={() => onNavigateTab && onNavigateTab('myworkload')}
        >
          <div className="ik-bento-label">My courses</div>
          <div className="ik-bento-big">{myAssignedCourseCount}</div>
          <div className="ik-bento-sub">Assigned this term</div>
          <div className="ik-bento-viz">
            <MiniBarChartSvg bars={[26, 48, 38, 70, 56, 84, 62, 74, 48]} />
          </div>
        </button>

        <button
          type="button"
          className="ik-bento-card ik-bento-tall"
          onClick={() => onNavigateTab && onNavigateTab('facultyform')}
        >
          <div className="ik-bento-label">Preference form</div>
          <div className="ik-bento-big" style={{ color: formEnabled ? '#16a34a' : '#dc2626' }}>
            {formEnabled ? 'Open' : 'Closed'}
          </div>
          <div className="ik-bento-sub">{editEnabled ? 'Editing allowed' : 'Edits locked'}</div>
          <div className="ik-bento-viz">
            <MiniAreaSparkSvg />
          </div>
        </button>

        <button
          type="button"
          className="ik-bento-card ik-bento-compact"
          onClick={() => onNavigateTab && onNavigateTab('mysubmissions')}
        >
          <div className="ik-dot-label">
            <span className={`ik-status-dot ${mySubmission ? 'is-green' : 'is-orange'}`} />
            <span>My submission</span>
          </div>
          <div className="ik-compact-stack">
            <span className="ik-compact-val">{mySubmission ? '01' : '00'}</span>
            <span className="ik-compact-sub">{mySubmission ? 'Submitted' : 'Pending submit'}</span>
          </div>
        </button>

        <button
          type="button"
          className="ik-bento-card ik-bento-compact"
          onClick={() => onNavigateTab && onNavigateTab('courses')}
        >
          <div className="ik-dot-label">
            <span className="ik-status-dot is-cobalt" />
            <span>Courses</span>
          </div>
          <div className="ik-compact-stack">
            <span className="ik-compact-val">{liveCoursesCount}</span>
            <span className="ik-compact-sub">{submissionsCount} dept submits</span>
          </div>
        </button>
      </div>

      {/* ── Faculty Features List ── */}
      <div className="ik-section-head">
        <h2 className="ik-section-title">Your Features</h2>
        <button
          type="button"
          className="ik-view-all-link"
          onClick={() => onNavigateTab && onNavigateTab('profile')}
        >
          Profile ›
        </button>
      </div>

      <div className="ik-grouped-card">
        <button type="button" className="ik-grouped-row" onClick={() => onNavigateTab && onNavigateTab('facultyform')}>
          <span className="ik-row-icon-box">📝</span>
          <span className="ik-row-center">
            <span className="ik-row-title">Course Preference Form</span>
            <span className="ik-row-sub">Select &amp; rank up to 5 subjects</span>
          </span>
          <span className="ik-row-right">
            <span className="ik-row-cap" style={{ color: formEnabled ? '#16a34a' : '#64748b' }}>
              {formEnabled ? 'Open ›' : 'View ›'}
            </span>
          </span>
        </button>

        <button type="button" className="ik-grouped-row" onClick={() => onNavigateTab && onNavigateTab('myworkload')}>
          <span className="ik-row-icon-box">💼</span>
          <span className="ik-row-center">
            <span className="ik-row-title">My Assigned Workload</span>
            <span className="ik-row-sub">Weekly L / T / P hours &amp; target</span>
          </span>
          <span className="ik-row-right">
            <span className="ik-row-amount">{myAssignedCourseCount}</span>
            <span className="ik-row-cap">courses</span>
          </span>
        </button>

        <button type="button" className="ik-grouped-row" onClick={() => onNavigateTab && onNavigateTab('mysubmissions')}>
          <span className="ik-row-icon-box">✅</span>
          <span className="ik-row-center">
            <span className="ik-row-title">My Submissions</span>
            <span className="ik-row-sub">{mySubmission ? 'View or edit choices' : 'Not submitted yet'}</span>
          </span>
          <span className="ik-row-right">
            <span className="ik-row-cap">{mySubmission ? 'On file ›' : 'Open ›'}</span>
          </span>
        </button>

        <button type="button" className="ik-grouped-row" onClick={() => onNavigateTab && onNavigateTab('courses')}>
          <span className="ik-row-icon-box">📚</span>
          <span className="ik-row-center">
            <span className="ik-row-title">Course Catalog</span>
            <span className="ik-row-sub">Browse subjects for this semester</span>
          </span>
          <span className="ik-row-right">
            <span className="ik-row-amount">{liveCoursesCount}</span>
            <span className="ik-row-cap">courses</span>
          </span>
        </button>
      </div>
    </div>
  );
};
