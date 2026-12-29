import React, { useState, useEffect } from 'react';
import { useAcademicPeriod } from '../AcademicPeriodContext';

const MobileAppTopBar = ({
  title = 'CSE Work',
  subtitle = '',
  user = {},
  isAdmin = false,
  canSwitchRole = false,
  onSwitchRole,
  onOpenProfile,
  onLogout,
  onRefresh,
  hasAttentionDot = false,
  onBack,
  backLabel = 'Back',
}) => {
  const {
    academicYears = [],
    selectedAcademicYearId,
    selectedAcademicYear,
    selectedSemester,
    changeAcademicPeriod,
  } = useAcademicPeriod();

  const [periodOpen, setPeriodOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  const publicUrl = process.env.PUBLIC_URL || '';
  const initials = String(user?.name || 'U')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || 'U';

  useEffect(() => {
    if (!periodOpen && !accountOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setPeriodOpen(false);
        setAccountOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [periodOpen, accountOpen]);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    if (periodOpen || accountOpen) {
      document.body.classList.add('inkora-sheet-open');
    } else {
      document.body.classList.remove('inkora-sheet-open');
    }
    return () => document.body.classList.remove('inkora-sheet-open');
  }, [periodOpen, accountOpen]);

  const currentYearObj = academicYears.find(
    (y) => String(y.id || y._id) === String(selectedAcademicYearId)
  );
  const availableSemesters = currentYearObj?.semesters || ['ODD', 'EVEN'];
  const shortYear = selectedAcademicYear
    ? selectedAcademicYear.replace(/^20(\d{2})-20(\d{2})$/, '$1-$2')
    : 'Period';

  return (
    <>
      <header className="ik-topbar">
        <div className="ik-topbar-left">
          {onBack ? (
            <button
              type="button"
              className="ik-back-circle"
              onClick={onBack}
              aria-label={backLabel}
              title={backLabel}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
          ) : (
            <div className="ik-app-icon-box">
              <img src={`${publicUrl}/logo.webp`} alt="CSE Logo" className="ik-app-logo-img" />
            </div>
          )}

          <div className="ik-topbar-titles">
            <div className="ik-topbar-title-row">
              <span className="ik-topbar-title">{title}</span>
              <span className={`ik-topbar-role-tag${isAdmin ? ' is-admin' : ''}`}>
                {isAdmin ? 'Admin' : 'Faculty'}
              </span>
            </div>
            <button
              type="button"
              className="ik-topbar-period-sub"
              onClick={() => setPeriodOpen(true)}
              aria-label="Change academic year or semester"
            >
              <svg className="ik-period-cal-svg" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="18" rx="3" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
              <span className="ik-period-text">{subtitle || `${shortYear} · ${selectedSemester || 'ODD'}`}</span>
              <span className="ik-sub-caret" aria-hidden="true">▾</span>
            </button>
          </div>
        </div>

        <div className="ik-topbar-right">
          <button
            type="button"
            className="ik-circle-icon-btn"
            onClick={() => {
              if (onRefresh) onRefresh();
              setPeriodOpen(true);
            }}
            aria-label="Academic period and sync"
            title="Academic period & sync"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            <span className={`ik-bell-dot${hasAttentionDot ? ' is-warn' : ''}`} />
          </button>

          <button
            type="button"
            className="ik-avatar-btn"
            onClick={() => setAccountOpen(true)}
            aria-label="Account and profile menu"
            title={user?.name || 'Profile & Role'}
          >
            {user?.name ? (
              <span className="ik-avatar-initials" aria-hidden="true">{initials}</span>
            ) : (
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
            )}
            <span className="ik-avatar-badge-dot" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* ── Academic Period & Sync Bottom Sheet ── */}
      {periodOpen && (
        <div className="ik-sheet-backdrop" onClick={() => setPeriodOpen(false)}>
          <div className="ik-sheet" role="dialog" aria-modal="true" aria-label="Academic Period" onClick={(e) => e.stopPropagation()}>
            <div className="ik-sheet-handle" />
            <div className="ik-sheet-header">
              <div>
                <h3 className="ik-sheet-title">Academic Period &amp; Sync</h3>
                <p className="ik-sheet-sub">Switch year or semester across the app</p>
              </div>
              <button type="button" className="ik-sheet-close" onClick={() => setPeriodOpen(false)} aria-label="Close">
                ✕
              </button>
            </div>

            <div className="ik-period-sheet-body">
              <div className="ik-period-field">
                <label>Academic Year</label>
                <div className="ik-pill-selector">
                  {academicYears.length > 0 ? academicYears.map((y) => {
                    const yId = y.id || y._id;
                    const active = String(yId) === String(selectedAcademicYearId);
                    return (
                      <button
                        key={yId}
                        type="button"
                        className={`ik-choice-pill${active ? ' active' : ''}`}
                        onClick={() => changeAcademicPeriod(yId, selectedSemester)}
                      >
                        {y.name}
                      </button>
                    );
                  }) : <span className="ik-sheet-sub">Loading years...</span>}
                </div>
              </div>

              <div className="ik-period-field">
                <label>Semester</label>
                <div className="ik-pill-selector">
                  {availableSemesters.map((sem) => {
                    const semType = typeof sem === 'string' ? sem : sem.semesterType;
                    const active = selectedSemester === semType;
                    return (
                      <button
                        key={semType}
                        type="button"
                        className={`ik-choice-pill${active ? ' active' : ''}`}
                        onClick={() => changeAcademicPeriod(selectedAcademicYearId, semType)}
                      >
                        {semType === 'ODD' ? 'ODD Semester' : 'EVEN Semester'}
                      </button>
                    );
                  })}
                </div>
              </div>

              {onRefresh && (
                <button
                  type="button"
                  className="ik-sheet-primary-btn"
                  onClick={() => {
                    onRefresh();
                    setPeriodOpen(false);
                  }}
                >
                  ↻ Sync Latest Data Now
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Account & Role Bottom Sheet ── */}
      {accountOpen && (
        <div className="ik-sheet-backdrop" onClick={() => setAccountOpen(false)}>
          <div className="ik-sheet" role="dialog" aria-modal="true" aria-label="Account menu" onClick={(e) => e.stopPropagation()}>
            <div className="ik-sheet-handle" />
            <div className="ik-account-hero">
              <div className="ik-account-avatar-lg">{initials}</div>
              <div className="ik-account-meta">
                <div className="ik-account-name">{user?.name || 'User'}</div>
                <div className="ik-account-sub">
                  ID: {user?.id || user?.empId || '—'} · {isAdmin ? 'Administrator' : 'Faculty'}
                </div>
              </div>
              <button type="button" className="ik-sheet-close" onClick={() => setAccountOpen(false)} aria-label="Close">
                ✕
              </button>
            </div>

            <div className="ik-quick-list">
              {onOpenProfile && (
                <button
                  type="button"
                  className="ik-quick-row"
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenProfile();
                  }}
                >
                  <span className="ik-quick-icon nm-tile-cobalt">👤</span>
                  <span className="ik-quick-text">
                    <span className="ik-quick-title">My Profile</span>
                    <span className="ik-quick-desc">Personal details, capacity &amp; password</span>
                  </span>
                  <span className="ik-quick-chevron">›</span>
                </button>
              )}

              {canSwitchRole && onSwitchRole && (
                <button
                  type="button"
                  className="ik-quick-row"
                  onClick={() => {
                    setAccountOpen(false);
                    onSwitchRole();
                  }}
                >
                  <span className="ik-quick-icon nm-tile-indigo">⇄</span>
                  <span className="ik-quick-text">
                    <span className="ik-quick-title">Switch Role View</span>
                    <span className="ik-quick-desc">Currently in {isAdmin ? 'Admin' : 'Faculty'} mode</span>
                  </span>
                  <span className="ik-quick-chevron">›</span>
                </button>
              )}
            </div>

            {onLogout && (
              <div className="ik-sheet-footer-actions">
                <button
                  type="button"
                  className="ik-sheet-danger-btn"
                  onClick={() => {
                    setAccountOpen(false);
                    onLogout();
                  }}
                >
                  Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default MobileAppTopBar;
