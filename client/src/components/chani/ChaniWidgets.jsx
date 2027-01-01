import React from 'react';
import {
  SectionMatchesWidget,
  SectionDetailsWidget,
  SectionComparisonWidget,
  ProgramsOverviewWidget,
  YearDetailsWidget,
  CourseCatalogWidget,
  FacultyCapacityTableWidget,
  FacultyRecommendationsWidget,
  AcademicYearDetailsWidget,
  AcademicYearComparisonWidget,
} from './ChaniAcademicWidgets';

const STATUS_META = {
  green: { label: 'Balanced', cls: 'chani-status-green' },
  blue: { label: 'Underloaded', cls: 'chani-status-blue' },
  red: { label: 'Overloaded', cls: 'chani-status-red' },
  amber: { label: 'Pending', cls: 'chani-status-amber' },
  grey: { label: 'Unassigned', cls: 'chani-status-grey' },
};

const getStatusBadge = (status = '', statusColor = '') => {
  const key = String(statusColor || '').toLowerCase();
  const meta = STATUS_META[key] || (
    /overload/i.test(status) ? STATUS_META.red :
    /balanc/i.test(status) ? STATUS_META.green :
    /under/i.test(status) ? STATUS_META.blue :
    /pending/i.test(status) ? STATUS_META.amber :
    STATUS_META.grey
  );
  return <span className={`chani-badge ${meta.cls}`}>{status || meta.label}</span>;
};

const getInitials = (name = '') => {
  const cleaned = String(name || '').replace(/^(prof\.?|dr\.?|mr\.?|mrs\.?|ms\.?)\s+/i, '').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((p) => p[0]).join('') || 'FA').toUpperCase();
};

const formatDateShort = (val) => {
  if (!val) return 'Not available';
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? 'Not available' : d.toLocaleDateString();
};

const isSafeImageSrc = (src = '') => {
  const s = String(src || '').trim();
  if (!s) return false;
  if (s.startsWith('/') && !s.startsWith('//') && !s.includes('..')) return true;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return true;
  return /^https:\/\//i.test(s);
};

export const ChaniPeriodMeta = ({ period, retrievedAt }) => {
  if (!period?.label && !period?.academicYear) return null;
  return (
    <div className="chani-widget-meta">
      <span className="chani-period-tag">
        {period.label || `${period.academicYear} (${period.semester || 'ODD'})`}
      </span>
      {retrievedAt && (
        <span className="chani-time-tag">
          {new Date(retrievedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      )}
    </div>
  );
};

export const FacultyMatchPicker = ({ widget, onSelectFaculty }) => {
  const matches = widget.matches || [];
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">{widget.title || 'Matching Faculty'}</span>
        <ChaniPeriodMeta period={widget.period} />
      </div>
      {matches.length === 0 ? (
        <div className="chani-empty-box">No faculty members matched this filter.</div>
      ) : (
        <div className="chani-match-list">
          {matches.map((m) => (
            <button
              key={m.empId}
              type="button"
              className="chani-match-card"
              onClick={() => onSelectFaculty?.(m.empId)}
            >
              <div className="chani-match-avatar">{getInitials(m.name)}</div>
              <div className="chani-match-main">
                <div className="chani-match-name">{m.name}</div>
                <div className="chani-match-sub">
                  <span>ID: <strong>{m.empId}</strong></span>
                  <span>{m.designation}</span>
                  <span>{m.department}</span>
                </div>
              </div>
              <div className="chani-match-right">
                <div className="chani-match-hrs">{m.assignedHours}h / {m.targetCapacity}h</div>
                {getStatusBadge(m.status, m.statusColor)}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const FacultyProfileCard = ({ profile, period, onNavigateRoute }) => {
  if (!profile) return null;
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">Faculty Profile</span>
        <ChaniPeriodMeta period={period} />
      </div>
      <div className="chani-profile-top">
        <div className="chani-profile-avatar">
          {isSafeImageSrc(profile.profilePicture) ? (
            <img src={profile.profilePicture} alt={profile.name} />
          ) : (
            <span>{getInitials(profile.name)}</span>
          )}
        </div>
        <div className="chani-profile-identity">
          <div className="chani-profile-name">{profile.name || 'Not available'}</div>
          <div className="chani-profile-role">
            {profile.designation || 'Not available'} · {profile.department || 'Not available'}
          </div>
          <div className="chani-profile-pills">
            <span className="chani-chip">Emp ID: <strong>{profile.empId}</strong></span>
            <span className="chani-chip">{profile.employmentStatus || 'Active'}</span>
          </div>
        </div>
      </div>

      <div className="chani-kv-grid">
        <div className="chani-kv"><span>Email</span><strong>{profile.email || 'Not available'}</strong></div>
        <div className="chani-kv"><span>Mobile</span><strong>{profile.mobile || 'Not available'}</strong></div>
        <div className="chani-kv"><span>Cluster</span><strong>{profile.cluster || 'Not available'}</strong></div>
        <div className="chani-kv"><span>Joined / Relieved</span><strong>{formatDateShort(profile.joiningDate)} / {profile.relievingDate ? formatDateShort(profile.relievingDate) : 'Active'}</strong></div>
      </div>

      {((profile.assignedPrograms?.length > 0) || (profile.assignedStudentYears?.length > 0) || (profile.assignedSections?.length > 0)) && (
        <div className="chani-profile-pills" style={{ marginTop: 8 }}>
          {(profile.assignedPrograms || []).map((p) => (
            <span key={`p_${p}`} className="chani-chip">Program: <strong>{p}</strong></span>
          ))}
          {(profile.assignedStudentYears || []).map((y) => (
            <span key={`y_${y}`} className="chani-chip">Year: <strong>{y}</strong></span>
          ))}
          {(profile.assignedSections || []).map((s) => (
            <span key={`s_${s}`} className="chani-chip">Sec: <strong>{s}</strong></span>
          ))}
        </div>
      )}

      {onNavigateRoute && (
        <div className="chani-action-row">
          <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/faculty')}>
            View Faculty Directory
          </button>
          <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/workload')}>
            View Workload
          </button>
          <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/allocation')}>
            View Allocation
          </button>
        </div>
      )}
    </div>
  );
};

export const WorkloadSummaryCard = ({ workload, profile, period }) => {
  if (!workload) return null;
  const pct = Math.min(100, Math.max(0, Number(workload.utilizationPercent || 0)));
  const barColor =
    workload.statusColor === 'red' ? '#ef4444' :
    workload.statusColor === 'green' ? '#16a34a' :
    workload.statusColor === 'blue' ? '#2563eb' : '#64748b';

  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">
          Workload Summary{profile?.name ? ` · ${profile.name}` : ''}
        </span>
        <div className="chani-head-right">
          {getStatusBadge(workload.status, workload.statusColor)}
          <ChaniPeriodMeta period={period} />
        </div>
      </div>

      <div className="chani-kpi-grid">
        <div className="chani-kpi"><span>Target</span><strong>{workload.targetCapacity}h</strong></div>
        <div className="chani-kpi"><span>Assigned</span><strong>{workload.assignedHours}h</strong></div>
        <div className="chani-kpi"><span>Remaining</span><strong>{workload.remainingHours}h</strong></div>
        <div className="chani-kpi"><span>Excess</span><strong className={workload.excessHours > 0 ? 'chani-txt-red' : ''}>{workload.excessHours}h</strong></div>
      </div>

      <div className="chani-progress-wrap">
        <div className="chani-progress-labels">
          <span>Utilization</span>
          <strong>{workload.utilizationPercent}% ({workload.assignedHours}h / {workload.targetCapacity}h)</strong>
        </div>
        <div className="chani-progress-track">
          <div className="chani-progress-fill" style={{ width: `${pct}%`, background: barColor }} />
        </div>
      </div>

      <div className="chani-ltp-row">
        <span>Theory (L): <strong>{workload.theoryHours}h</strong></span>
        <span>Tutorial (T): <strong>{workload.tutorialHours}h</strong></span>
        <span>Lab (P): <strong>{workload.labHours}h</strong></span>
        <span>Courses: <strong>{workload.courseCount}</strong></span>
        <span>Sections: <strong>{workload.sectionCount}</strong></span>
        <span>Admin Load: <strong>{workload.administrativeWorkload || 'Not available'}</strong></span>
      </div>
    </div>
  );
};

export const CourseAllocationTable = ({ allocations = [], period, profile, onNavigateRoute }) => (
  <div className="chani-widget-card">
    <div className="chani-widget-head">
      <span className="chani-widget-title">
        Course Allocations ({allocations.length}){profile?.empId ? ` · ${profile.empId}` : ''}
      </span>
      <ChaniPeriodMeta period={period} />
    </div>
    {allocations.length === 0 ? (
      <div className="chani-empty-box">No course allocations assigned for this academic period.</div>
    ) : (
      <div className="chani-table-scroll">
        <table className="chani-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Course</th>
              <th>Type</th>
              <th>Year / Sec</th>
              <th>Role</th>
              <th>L-T-P</th>
              <th>Total</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {allocations.map((a) => (
              <tr key={a.id}>
                <td className="chani-mono">{a.courseCode}</td>
                <td>{a.courseName}</td>
                <td>{a.courseType}</td>
                <td>{a.studentYear}-{a.section}</td>
                <td>{a.facultyRole}</td>
                <td>{a.theoryHours}-{a.tutorialHours}-{a.labHours}</td>
                <td><strong>{a.totalHours}h</strong></td>
                <td>
                  <span className={`chani-badge ${a.approvalStatus?.includes('Visible') ? 'chani-status-green' : 'chani-status-amber'}`}>
                    {a.approvalStatus || 'Draft'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
    {onNavigateRoute && allocations.length > 0 && (
      <div className="chani-action-row">
        <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/allocation')}>
          View Allocation Matrix
        </button>
      </div>
    )}
  </div>
);

export const TimetableCard = ({ timetable, period }) => (
  <div className="chani-widget-card">
    <div className="chani-widget-head">
      <span className="chani-widget-title">Timetable &amp; Day-Wise Schedule</span>
      <ChaniPeriodMeta period={period} />
    </div>
    {!timetable?.hasRecordedTimetable ? (
      <div className="chani-empty-box">
        No day-wise timetable slots have been recorded in the database for this period.
      </div>
    ) : (
      <div className="chani-day-grid">
        {(timetable.dayWise || []).map((d) => (
          <div key={d.day} className="chani-day-card">
            <div className="chani-day-title">{d.day} ({d.slotCount} period{d.slotCount > 1 ? 's' : ''})</div>
            {(d.entries || []).map((e, idx) => (
              <div key={idx} className="chani-day-slot">
                <span className="chani-mono">P{e.period}</span>
                <span>{e.courseCode} ({e.studentYear}-{e.section})</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    )}
  </div>
);

export const PreferencesCard = ({ preferences, submissionStatus, period }) => (
  <div className="chani-widget-card">
    <div className="chani-widget-head">
      <span className="chani-widget-title">Preference Submissions</span>
      <div className="chani-head-right">
        <span className={`chani-badge ${preferences?.submitted ? 'chani-status-green' : 'chani-status-amber'}`}>
          {preferences?.submitted ? 'Submitted' : 'Pending'}
        </span>
        <ChaniPeriodMeta period={period} />
      </div>
    </div>
    {submissionStatus && (
      <div className="chani-sub-meta">
        Form: <strong>{submissionStatus.formEnabled ? 'Open' : 'Closed'}</strong> · Edit: <strong>{submissionStatus.editEnabled ? 'Enabled' : 'Disabled'}</strong>
        {preferences?.submittedAt ? ` · Submitted: ${formatDateShort(preferences.submittedAt)}` : ''}
      </div>
    )}
    {(preferences?.preferences || []).length === 0 ? (
      <div className="chani-empty-box">No submitted course preferences recorded for this period.</div>
    ) : (
      <ol className="chani-pref-list">
        {preferences.preferences.map((p) => (
          <li key={p.rank}>
            <span className="chani-mono">{p.subjectCode}</span> — {p.subjectName} ({p.program} {p.year})
          </li>
        ))}
      </ol>
    )}
  </div>
);

export const DonutChartSvg = ({ slices = [] }) => {
  const total = slices.reduce((sum, s) => sum + Number(s.value || 0), 0);
  if (total <= 0) return null;
  let offset = 0;
  const r = 36;
  const c = 2 * Math.PI * r;

  return (
    <div className="chani-donut-wrap">
      <svg viewBox="0 0 100 100" className="chani-donut-svg" aria-label="Workload status distribution donut chart">
        {slices.map((s) => {
          const val = Number(s.value || 0);
          if (val <= 0) return null;
          const dash = (val / total) * c;
          const el = (
            <circle
              key={s.label}
              cx="50"
              cy="50"
              r={r}
              fill="transparent"
              stroke={s.color}
              strokeWidth="14"
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 50 50)"
            />
          );
          offset += dash;
          return el;
        })}
        <text x="50" y="50" textAnchor="middle" dy="0.35em" className="chani-donut-center">
          {total}
        </text>
      </svg>
      <div className="chani-donut-legend">
        {slices.map((s) => (
          <div key={s.label} className="chani-legend-row">
            <span className="chani-legend-dot" style={{ background: s.color }} />
            <span>{s.label}</span>
            <strong>{s.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
};

export const HorizontalBarChart = ({ items = [], maxVal = 0 }) => {
  const peak = maxVal > 0 ? maxVal : Math.max(1, ...items.map(i => Number(i.value || 0)));
  return (
    <div className="chani-bars">
      {items.map((item) => {
        const pct = Math.min(100, Math.round((Number(item.value || 0) / peak) * 100));
        return (
          <div key={item.label} className="chani-bar-row">
            <div className="chani-bar-meta">
              <span title={item.label}>{item.label}</span>
              <strong>{item.displayValue || item.value}</strong>
            </div>
            <div className="chani-bar-track">
              <div className="chani-bar-fill" style={{ width: `${pct}%`, background: item.color || '#2557d6' }} />
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const DepartmentSummaryWidget = ({ summary }) => {
  if (!summary) return null;
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">{summary.department} Workload Summary</span>
        <ChaniPeriodMeta period={summary.period} />
      </div>
      <div className="chani-kpi-grid">
        <div className="chani-kpi"><span>Faculty</span><strong>{summary.totalFaculty}</strong></div>
        <div className="chani-kpi"><span>Assigned</span><strong>{summary.totalAssignedHours}h</strong></div>
        <div className="chani-kpi"><span>Capacity</span><strong>{summary.totalTargetCapacity}h</strong></div>
        <div className="chani-kpi"><span>Utilization</span><strong>{summary.utilizationPercent}%</strong></div>
      </div>
      <DonutChartSvg
        slices={[
          { label: 'Balanced', value: summary.balancedCount, color: '#16a34a' },
          { label: 'Underloaded', value: summary.underloadedCount, color: '#2563eb' },
          { label: 'Overloaded', value: summary.overloadedCount, color: '#ef4444' },
          { label: 'Unassigned', value: summary.unassignedCount, color: '#64748b' },
        ]}
      />
      <div className="chani-ltp-row">
        <span>Theory: <strong>{summary.totalTheoryHours}h</strong></span>
        <span>Tutorial: <strong>{summary.totalTutorialHours}h</strong></span>
        <span>Lab: <strong>{summary.totalLabHours}h</strong></span>
      </div>
    </div>
  );
};

export const ComparisonWidget = ({ data }) => {
  if (!data) return null;
  const a = data.periodA;
  const b = data.periodB;
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">{data.name} ({data.empId}) · Comparison</span>
      </div>
      <div className="chani-table-scroll">
        <table className="chani-table">
          <thead>
            <tr>
              <th>Metric</th>
              <th>{a.label}</th>
              <th>{b.label}</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Assigned / Target</td><td><strong>{a.assignedHours}h</strong> / {a.targetCapacity}h</td><td><strong>{b.assignedHours}h</strong> / {b.targetCapacity}h</td></tr>
            <tr><td>Utilization</td><td>{a.utilizationPercent}%</td><td>{b.utilizationPercent}%</td></tr>
            <tr><td>L / T / P</td><td>{a.theoryHours} / {a.tutorialHours} / {a.labHours}</td><td>{b.theoryHours} / {b.tutorialHours} / {b.labHours}</td></tr>
            <tr><td>Courses / Sections</td><td>{a.courseCount} / {a.sectionCount}</td><td>{b.courseCount} / {b.sectionCount}</td></tr>
            <tr><td>Status</td><td>{getStatusBadge(a.status, a.statusColor)}</td><td>{getStatusBadge(b.status, b.statusColor)}</td></tr>
          </tbody>
        </table>
      </div>
      <HorizontalBarChart
        items={[
          { label: a.label, value: a.assignedHours, displayValue: `${a.assignedHours}h (${a.utilizationPercent}%)`, color: '#2563eb' },
          { label: b.label, value: b.assignedHours, displayValue: `${b.assignedHours}h (${b.utilizationPercent}%)`, color: '#7c3aed' },
        ]}
      />
    </div>
  );
};

export const SemesterComparisonWidget = ({ data }) => {
  if (!data) return null;
  const { odd, even } = data;
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">{data.academicYear} · Odd vs Even Semester</span>
      </div>
      <div className="chani-table-scroll">
        <table className="chani-table">
          <thead>
            <tr><th>Metric</th><th>ODD</th><th>EVEN</th></tr>
          </thead>
          <tbody>
            <tr><td>Total Faculty</td><td>{odd.totalFaculty}</td><td>{even.totalFaculty}</td></tr>
            <tr><td>Assigned / Target</td><td>{odd.totalAssignedHours}h / {odd.totalTargetCapacity}h</td><td>{even.totalAssignedHours}h / {even.totalTargetCapacity}h</td></tr>
            <tr><td>Utilization</td><td>{odd.utilizationPercent}%</td><td>{even.utilizationPercent}%</td></tr>
            <tr><td>Overloaded / Balanced / Under / Zero</td><td>{odd.overloadedCount}/{odd.balancedCount}/{odd.underloadedCount}/{odd.unassignedCount}</td><td>{even.overloadedCount}/{even.balancedCount}/{even.underloadedCount}/{even.unassignedCount}</td></tr>
          </tbody>
        </table>
      </div>
      <HorizontalBarChart
        items={[
          { label: `${data.academicYear} ODD`, value: odd.totalAssignedHours, displayValue: `${odd.totalAssignedHours}h`, color: '#2563eb' },
          { label: `${data.academicYear} EVEN`, value: even.totalAssignedHours, displayValue: `${even.totalAssignedHours}h`, color: '#0891b2' },
        ]}
      />
    </div>
  );
};

export const DistributionWidget = ({ data }) => {
  if (!data) return null;
  const designations = data.designations || [];
  const imb = data.imbalanceSummary;
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">Designation Workload Distribution</span>
        <ChaniPeriodMeta period={data.period} />
      </div>
      {imb && (
        <div className="chani-sub-meta">
          Imbalance Check: <strong className="chani-txt-red">{imb.overloadedCount} overloaded (+{imb.totalExcessHours}h)</strong> vs{' '}
          <strong>{imb.underutilizedOrZeroCount} faculty ({imb.totalSpareCapacityHours}h spare)</strong>
        </div>
      )}
      <HorizontalBarChart
        maxVal={100}
        items={designations.map((d) => ({
          label: `${d.designation} (${d.facultyCount})`,
          value: d.utilizationPercent,
          displayValue: `${d.totalAssigned}h / ${d.totalCapacity}h (${d.utilizationPercent}%)`,
          color: d.utilizationPercent > 100 ? '#ef4444' : d.utilizationPercent >= 80 ? '#16a34a' : '#2563eb',
        }))}
      />
    </div>
  );
};

export const FacultyListWidget = ({ widget, onSelectFaculty }) => {
  const list = widget.faculty || [];
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">{widget.title}</span>
        <ChaniPeriodMeta period={widget.period} />
      </div>
      {list.length === 0 ? (
        <div className="chani-empty-box">No faculty records matched this condition.</div>
      ) : (
        <div className="chani-table-scroll">
          <table className="chani-table">
            <thead>
              <tr>
                <th>Emp ID</th>
                <th>Faculty</th>
                <th>Designation</th>
                <th>Assigned / Cap</th>
                <th>Rem / Ex</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {list.map((f) => (
                <tr key={f.empId} className="chani-row-clickable" onClick={() => onSelectFaculty?.(f.empId)}>
                  <td className="chani-mono">{f.empId}</td>
                  <td>{f.name}</td>
                  <td>{f.designation}</td>
                  <td><strong>{f.assignedHours}h</strong> / {f.targetCapacity}h</td>
                  <td>{f.excessHours > 0 ? `+${f.excessHours}h` : `${f.remainingHours}h`}</td>
                  <td>{getStatusBadge(f.status, f.statusColor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const LabRankingWidget = ({ widget, onSelectFaculty }) => {
  const list = widget.faculty || [];
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">Highest Laboratory Workload ({list.length})</span>
        <ChaniPeriodMeta period={widget.period} />
      </div>
      {list.length === 0 ? (
        <div className="chani-empty-box">No laboratory hours assigned in this period.</div>
      ) : (
        <HorizontalBarChart
          items={list.map((f) => ({
            label: `${f.name} (${f.empId})`,
            value: f.labHours,
            displayValue: `${f.labHours}h lab (${f.assignedHours}h total)`,
            color: '#0891b2',
          }))}
        />
      )}
      {list.length > 0 && onSelectFaculty && (
        <div className="chani-action-row">
          <button type="button" className="chani-link-btn" onClick={() => onSelectFaculty(list[0].empId)}>
            Inspect {list[0].name}
          </button>
        </div>
      )}
    </div>
  );
};

export const PendingSubmissionsWidget = ({ data, onSelectFaculty }) => {
  if (!data) return null;
  const list = data.pendingFaculty || [];
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">Pending Preference Submissions ({data.pendingCount})</span>
        <ChaniPeriodMeta period={data.period} />
      </div>
      <div className="chani-kpi-grid">
        <div className="chani-kpi"><span>Total Faculty</span><strong>{data.totalFaculty}</strong></div>
        <div className="chani-kpi"><span>Submitted</span><strong style={{ color: '#16a34a' }}>{data.submittedCount}</strong></div>
        <div className="chani-kpi"><span>Pending</span><strong style={{ color: '#d97706' }}>{data.pendingCount}</strong></div>
        <div className="chani-kpi"><span>Form Status</span><strong>{data.formEnabled ? 'Open' : 'Closed'}</strong></div>
      </div>
      {list.length === 0 ? (
        <div className="chani-empty-box">All active faculty members have submitted their preferences.</div>
      ) : (
        <div className="chani-table-scroll">
          <table className="chani-table">
            <thead>
              <tr><th>Emp ID</th><th>Name</th><th>Designation</th><th>Assigned</th></tr>
            </thead>
            <tbody>
              {list.map((f) => (
                <tr key={f.empId} className="chani-row-clickable" onClick={() => onSelectFaculty?.(f.empId)}>
                  <td className="chani-mono">{f.empId}</td>
                  <td>{f.name}</td>
                  <td>{f.designation}</td>
                  <td>{f.assignedHours}h / {f.targetCapacity}h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const PendingAllocationsWidget = ({ data, onNavigateRoute }) => {
  if (!data) return null;
  const list = data.pendingCourses || [];
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">Unallocated / Partial Courses ({list.length})</span>
        <ChaniPeriodMeta period={data.period} />
      </div>
      <div className="chani-sub-meta">
        Total Courses: <strong>{data.totalCourses}</strong> · Completely Unallocated: <strong>{data.completelyUnallocatedCount}</strong> · Partial: <strong>{data.partiallyAllocatedCount}</strong>
      </div>
      {list.length === 0 ? (
        <div className="chani-empty-box">All courses in this period are fully allocated.</div>
      ) : (
        <div className="chani-table-scroll">
          <table className="chani-table">
            <thead>
              <tr><th>Code</th><th>Course</th><th>Year</th><th>Allocated</th><th>Missing Sections</th></tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.courseId}>
                  <td className="chani-mono">{c.subjectCode}</td>
                  <td>{c.subjectName}</td>
                  <td>{c.program} {c.year}</td>
                  <td>{c.allocatedCount} / {c.expectedSections || '—'}</td>
                  <td>{(c.unallocatedSections || []).join(', ') || (c.completelyUnallocated ? 'All sections' : '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {onNavigateRoute && (
        <div className="chani-action-row">
          <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/course-loads')}>
            Open Course Loads
          </button>
          <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/allocation')}>
            Open Allocation Matrix
          </button>
        </div>
      )}
    </div>
  );
};

export const CourseMappingWidget = ({ data, onSelectFaculty, onNavigateRoute }) => {
  if (!data) return null;
  const courses = data.courses || [];
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">Course Faculty Mapping ({data.courseCount})</span>
        <ChaniPeriodMeta period={data.period} />
      </div>
      {courses.length === 0 ? (
        <div className="chani-empty-box">No course allocations found for "{data.query}".</div>
      ) : (
        courses.map((c) => (
          <div key={`${c.courseId}_${c.subjectCode}`} className="chani-course-group">
            <div className="chani-course-group-head">
              <span className="chani-mono">{c.subjectCode}</span> · <strong>{c.subjectName}</strong> ({c.program} {c.year} · {c.courseType})
            </div>
            <div className="chani-table-scroll">
              <table className="chani-table">
                <thead>
                  <tr><th>Emp ID</th><th>Faculty</th><th>Section</th><th>Role</th><th>L-T-P</th><th>Total</th></tr>
                </thead>
                <tbody>
                  {(c.assignments || []).map((a, idx) => (
                    <tr key={`${a.empId}_${a.section}_${idx}`} className="chani-row-clickable" onClick={() => onSelectFaculty?.(a.empId)}>
                      <td className="chani-mono">{a.empId}</td>
                      <td>{a.empName}</td>
                      <td>{a.section}</td>
                      <td>{a.facultyRole}</td>
                      <td>{a.theoryHours}-{a.tutorialHours}-{a.labHours}</td>
                      <td><strong>{a.totalHours}h</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
      {onNavigateRoute && courses.length > 0 && (
        <div className="chani-action-row">
          <button type="button" className="chani-link-btn" onClick={() => onNavigateRoute('/allocation')}>
            View Allocation
          </button>
        </div>
      )}
    </div>
  );
};

export const AcademicYearsWidget = ({ data }) => {
  const years = data?.academicYears || [];
  return (
    <div className="chani-widget-card">
      <div className="chani-widget-head">
        <span className="chani-widget-title">Academic Years ({years.length})</span>
      </div>
      <div className="chani-table-scroll">
        <table className="chani-table">
          <thead>
            <tr><th>Academic Year</th><th>Status</th><th>Semesters</th></tr>
          </thead>
          <tbody>
            {years.map((y) => (
              <tr key={y.academicYear}>
                <td><strong>{y.academicYear}</strong> {y.isCurrent ? <span className="chani-badge chani-status-green">Current</span> : null}</td>
                <td>{y.status}</td>
                <td>{(y.semesters || []).map(s => `${s.semester}: ${s.status}`).join(' | ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default function ChaniWidgets({ widgets = [], retrievedAt, onSelectFaculty, onSelectSection, onNavigateRoute }) {
  if (!Array.isArray(widgets) || widgets.length === 0) return null;

  return (
    <div className="chani-widgets-stack">
      {widgets.map((w, idx) => {
        if (w.type === 'faculty_bundle' && w.bundle) {
          const b = w.bundle;
          return (
            <React.Fragment key={idx}>
              <FacultyProfileCard profile={b.profile} period={b.period} onNavigateRoute={onNavigateRoute} />
              <WorkloadSummaryCard workload={b.workload} profile={b.profile} period={b.period} />
              <CourseAllocationTable allocations={b.allocations} period={b.period} profile={b.profile} onNavigateRoute={onNavigateRoute} />
              <PreferencesCard preferences={b.preferences} submissionStatus={b.submissionStatus} period={b.period} />
              <TimetableCard timetable={b.timetable} period={b.period} />
            </React.Fragment>
          );
        }
        if (w.type === 'faculty_matches') {
          return <FacultyMatchPicker key={idx} widget={w} onSelectFaculty={onSelectFaculty} />;
        }
        if (w.type === 'workload_summary') {
          return <WorkloadSummaryCard key={idx} workload={w.workload} profile={w.profile} period={w.period} />;
        }
        if (w.type === 'allocations_table') {
          return <CourseAllocationTable key={idx} allocations={w.allocations} period={w.period} profile={w.profile} onNavigateRoute={onNavigateRoute} />;
        }
        if (w.type === 'timetable') {
          return <TimetableCard key={idx} timetable={w.timetable} period={w.period} />;
        }
        if (w.type === 'preferences') {
          return <PreferencesCard key={idx} preferences={w.preferences} submissionStatus={w.submissionStatus} period={w.period} />;
        }
        if (w.type === 'department_summary') {
          return <DepartmentSummaryWidget key={idx} summary={w.summary} />;
        }
        if (w.type === 'comparison') {
          return <ComparisonWidget key={idx} data={w.data} />;
        }
        if (w.type === 'semester_comparison') {
          return <SemesterComparisonWidget key={idx} data={w.data} />;
        }
        if (w.type === 'distribution') {
          return <DistributionWidget key={idx} data={w.data} />;
        }
        if (w.type === 'faculty_list') {
          return <FacultyListWidget key={idx} widget={w} onSelectFaculty={onSelectFaculty} />;
        }
        if (w.type === 'lab_ranking') {
          return <LabRankingWidget key={idx} widget={w} onSelectFaculty={onSelectFaculty} />;
        }
        if (w.type === 'pending_submissions') {
          return <PendingSubmissionsWidget key={idx} data={w.data} onSelectFaculty={onSelectFaculty} />;
        }
        if (w.type === 'pending_allocations') {
          return <PendingAllocationsWidget key={idx} data={w.data} onNavigateRoute={onNavigateRoute} />;
        }
        if (w.type === 'course_mapping') {
          return <CourseMappingWidget key={idx} data={w.data} onSelectFaculty={onSelectFaculty} onNavigateRoute={onNavigateRoute} />;
        }
        if (w.type === 'academic_years') {
          return <AcademicYearsWidget key={idx} data={w.data} />;
        }
        if (w.type === 'section_matches') {
          return <SectionMatchesWidget key={idx} period={w.period} matches={w.matches} onSelectSection={onSelectSection} />;
        }
        if (w.type === 'section_details') {
          return <SectionDetailsWidget key={idx} data={w.data} onSelectFaculty={onSelectFaculty} onNavigateRoute={onNavigateRoute} />;
        }
        if (w.type === 'section_comparison') {
          return <SectionComparisonWidget key={idx} data={w.data} />;
        }
        if (w.type === 'programs_overview') {
          return <ProgramsOverviewWidget key={idx} data={w.data} onNavigateRoute={onNavigateRoute} />;
        }
        if (w.type === 'year_details') {
          return <YearDetailsWidget key={idx} data={w.data} onSelectFaculty={onSelectFaculty} />;
        }
        if (w.type === 'course_catalog') {
          return <CourseCatalogWidget key={idx} title={w.title} data={w.data} onSelectFaculty={onSelectFaculty} />;
        }
        if (w.type === 'faculty_capacity_table') {
          return <FacultyCapacityTableWidget key={idx} title={w.title} period={w.period} faculty={w.faculty} onSelectFaculty={onSelectFaculty} />;
        }
        if (w.type === 'faculty_recommendations') {
          return <FacultyRecommendationsWidget key={idx} data={w.data} onSelectFaculty={onSelectFaculty} />;
        }
        if (w.type === 'academic_year_details') {
          return <AcademicYearDetailsWidget key={idx} data={w.data} />;
        }
        if (w.type === 'academic_year_comparison') {
          return <AcademicYearComparisonWidget key={idx} data={w.data} />;
        }
        if (w.type === 'warning' || w.type === 'empty') {
          return (
            <div key={idx} className={`chani-notice-box ${w.type === 'warning' ? 'chani-notice-warn' : ''}`}>
              <strong>{w.title}</strong>
              <div>{w.message}</div>
            </div>
          );
        }
        return null;
      })}
      {retrievedAt && (
        <div className="chani-retrieved-foot">
          Retrieved: {new Date(retrievedAt).toLocaleString()} · Read-only live DB query
        </div>
      )}
    </div>
  );
}
