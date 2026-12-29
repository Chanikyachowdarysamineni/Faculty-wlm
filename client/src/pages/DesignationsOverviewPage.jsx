import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAcademicPeriod } from '../AcademicPeriodContext';
import { useAuth } from '../AuthContext';
import { useToast } from '../Toast';
import { useMobileExperience } from '../utils/mobileApp';
import { authJsonHeaders } from '../utils/apiFetchAll';
import API from '../config';
import GlobalPeriodSelector from '../components/GlobalPeriodSelector';
import MobileAppTopBar from '../components/MobileAppTopBar';
import '../DesignationDetailsPage.css';

const isTaDesignation = (name = '') => {
  const n = String(name || '').toLowerCase();
  return (
    n.includes('teaching associate') ||
    n.includes('teaching assistant') ||
    n.includes('teaching instructor') ||
    n.startsWith('ta')
  );
};

const DesignationsOverviewPage = () => {
  const navigate = useNavigate();
  const isMobile = useMobileExperience();
  const { currentUser, onLogout } = useAuth();
  const { selectedAcademicYear, selectedSemester } = useAcademicPeriod();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rawDesignations, setRawDesignations] = useState([]);
  const [desigTab, setDesigTab] = useState('ALL'); // 'ALL' | 'FACULTY' | 'TA' | 'OVERLOADED'
  const [searchQuery, setSearchQuery] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  const fetchDesignations = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (selectedAcademicYear) params.append('academicYear', selectedAcademicYear);
      if (selectedSemester) params.append('semester', selectedSemester);

      const res = await fetch(`${API}/deva/stats/dashboard-analytics?${params.toString()}`, {
        headers: authJsonHeaders(),
        credentials: 'include',
      });
      const json = await res.json();
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.message || 'Failed to load designations');
      }
      const list = json.data.designationStats || json.data.taDesignationStats || [];
      setRawDesignations(list);
      setLastSyncedAt(new Date());
    } catch (err) {
      console.error('Error fetching designations list:', err);
      const msg = err.message || 'Could not load designation analytics';
      setError(msg);
      showToast?.error?.(msg);
    } finally {
      setLoading(false);
    }
  }, [selectedAcademicYear, selectedSemester, showToast]);

  useEffect(() => {
    fetchDesignations();
    const handleReload = () => fetchDesignations();
    window.addEventListener('wlm:designations_reload', handleReload);
    return () => window.removeEventListener('wlm:designations_reload', handleReload);
  }, [fetchDesignations]);

  const goBackHome = () => {
    try { sessionStorage.setItem('wlm_dash_mode', 'admin'); } catch {}
    navigate('/dashboard');
  };

  const counts = useMemo(() => {
    const ta = rawDesignations.filter((d) => isTaDesignation(d.designation || d.name)).length;
    const fac = rawDesignations.length - ta;
    const over = rawDesignations.filter(
      (d) => Number(d.remainingCapacity ?? 0) < 0 || Boolean(d.isOverloaded)
    ).length;
    return { all: rawDesignations.length, fac, ta, over };
  }, [rawDesignations]);

  const filteredDesignations = useMemo(() => {
    let list = rawDesignations;
    if (desigTab === 'FACULTY') {
      list = list.filter((d) => !isTaDesignation(d.designation || d.name));
    } else if (desigTab === 'TA') {
      list = list.filter((d) => isTaDesignation(d.designation || d.name));
    } else if (desigTab === 'OVERLOADED') {
      list = list.filter((d) => Number(d.remainingCapacity ?? 0) < 0 || Boolean(d.isOverloaded));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((d) => String(d.designation || d.name || '').toLowerCase().includes(q));
    }
    return list;
  }, [rawDesignations, desigTab, searchQuery]);

  const totals = useMemo(() => {
    const faculty = filteredDesignations.reduce((s, d) => s + (Number(d.count) || 0), 0);
    const capacity = filteredDesignations.reduce((s, d) => s + (Number(d.totalCapacity) || 0), 0);
    const allocated = filteredDesignations.reduce((s, d) => s + (Number(d.totalAllocated) || 0), 0);
    const remaining = capacity - allocated;
    const utilPct = capacity > 0 ? Math.round((allocated / capacity) * 100) : 0;
    return { faculty, capacity, allocated, remaining, utilPct };
  }, [filteredDesignations]);

  const syncLabel = lastSyncedAt
    ? `Synced ${lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : '';

  return (
    <div className="dd-container ik-desig-page">
      {isMobile ? (
        <MobileAppTopBar
          title="All Designations"
          subtitle={`${rawDesignations.length} Roles · ${selectedSemester || 'ODD'}`}
          user={currentUser}
          isAdmin={true}
          canSwitchRole={Boolean(currentUser?.canAccessAdmin)}
          onSwitchRole={() => {
            try { sessionStorage.setItem('wlm_dash_mode', 'faculty'); } catch {}
            navigate('/dashboard');
          }}
          onBack={goBackHome}
          backLabel="Back to Home Dashboard"
          onOpenProfile={() => navigate('/profile')}
          onLogout={onLogout}
          onRefresh={fetchDesignations}
          hasAttentionDot={counts.over > 0}
        />
      ) : (
        <div className="dd-topbar">
          <div className="dd-topbar-left">
            <button
              type="button"
              className="dd-back-btn"
              onClick={goBackHome}
              title="Return to Home Dashboard"
            >
              ← Back to Home Dashboard
            </button>
            <div className="dd-title-wrap">
              <div className="dd-title-icon">🏛️</div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <h1 className="dd-title">All Designations Workload</h1>
                  <span className="dd-badge dd-badge-primary">{rawDesignations.length} Designations</span>
                </div>
                <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                  Tap any designation card to view faculty capacity &amp; assigned workloads
                </div>
              </div>
            </div>
          </div>
          <div className="dd-topbar-right">
            <GlobalPeriodSelector />
          </div>
        </div>
      )}

      <div className="ik-desig-page-inner">
        {/* Prominent Back to Home Dashboard action strip on mobile */}
        {isMobile && (
          <div className="ik-desig-action-bar">
            <button
              type="button"
              className="ik-back-home-btn"
              onClick={goBackHome}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="19" y1="12" x2="5" y2="12" />
                <polyline points="12 19 5 12 12 5" />
              </svg>
              <span>Back to Home Dashboard</span>
            </button>
            <button
              type="button"
              className="ik-inline-sync-btn"
              onClick={fetchDesignations}
              disabled={loading}
            >
              {loading ? 'Syncing…' : (syncLabel ? `↻ ${syncLabel}` : '↻ Sync')}
            </button>
          </div>
        )}

        {/* Compact Summary KPI Bento */}
        <div className="ik-desig-kpi-strip">
          <div className="ik-desig-kpi-tile">
            <span className="ik-desig-kpi-val">{filteredDesignations.length}</span>
            <span className="ik-desig-kpi-lbl">Designations</span>
          </div>
          <div className="ik-desig-kpi-tile">
            <span className="ik-desig-kpi-val" style={{ color: '#2557d6' }}>{totals.faculty}</span>
            <span className="ik-desig-kpi-lbl">Total Staff</span>
          </div>
          <div className="ik-desig-kpi-tile">
            <span className="ik-desig-kpi-val" style={{ color: totals.remaining < 0 ? '#dc2626' : '#16a34a' }}>
              {totals.utilPct}%
            </span>
            <span className="ik-desig-kpi-lbl">{totals.allocated}h / {totals.capacity}h</span>
          </div>
        </div>

        {/* Search + Category Filter Pills */}
        <div className="ik-desig-controls">
          <div className="ik-desig-search-wrap">
            <svg className="ik-desig-search-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="search"
              className="ik-desig-search-input"
              placeholder="Search designation..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search designations"
            />
            {searchQuery && (
              <button
                type="button"
                className="ik-desig-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                ✕
              </button>
            )}
          </div>

          <div className="ik-pill-tabs" role="tablist" aria-label="Filter designations">
            <button
              type="button"
              className={`ik-pill-tab${desigTab === 'ALL' ? ' active' : ''}`}
              onClick={() => setDesigTab('ALL')}
            >
              All ({counts.all})
            </button>
            <button
              type="button"
              className={`ik-pill-tab${desigTab === 'FACULTY' ? ' active' : ''}`}
              onClick={() => setDesigTab('FACULTY')}
            >
              Faculty ({counts.fac})
            </button>
            <button
              type="button"
              className={`ik-pill-tab${desigTab === 'TA' ? ' active' : ''}`}
              onClick={() => setDesigTab('TA')}
            >
              TA &amp; Inst ({counts.ta})
            </button>
            {counts.over > 0 && (
              <button
                type="button"
                className={`ik-pill-tab is-warn-tab${desigTab === 'OVERLOADED' ? ' active' : ''}`}
                onClick={() => setDesigTab('OVERLOADED')}
              >
                Overloaded ({counts.over})
              </button>
            )}
          </div>
        </div>

        {/* Designations List Card */}
        <div className="ik-grouped-card ik-desig-full-card">
          {loading && rawDesignations.length === 0 ? (
            <div className="ik-grouped-empty">Loading all designations...</div>
          ) : error && rawDesignations.length === 0 ? (
            <div className="ik-grouped-empty" style={{ color: '#dc2626' }}>
              <div style={{ marginBottom: 10 }}>{error}</div>
              <button type="button" className="ik-inline-sync-btn" onClick={fetchDesignations}>
                ↻ Try Again
              </button>
            </div>
          ) : filteredDesignations.length === 0 ? (
            <div className="ik-grouped-empty">
              {searchQuery ? `No designation matches "${searchQuery}".` : 'No designations in this category.'}
            </div>
          ) : (
            filteredDesignations.map((item) => {
              const name = item.designation || item.name || 'Unnamed Designation';
              const dId = item.id || item.designationId || item._id;
              const allocHrs = Number(item.totalAllocated ?? 0);
              const capHrs = Number(item.totalCapacity ?? 0);
              const remHrs = Number(item.remainingCapacity ?? (capHrs - allocHrs));
              const isOver = remHrs < 0 || Boolean(item.isOverloaded);
              const utilPct = capHrs > 0 ? Math.min(100, Math.round((allocHrs / capHrs) * 100)) : 0;

              return (
                <button
                  key={dId || name}
                  type="button"
                  className="ik-grouped-row ik-desig-full-row"
                  onClick={() =>
                    dId &&
                    navigate(`/admin/designations/${dId}`, {
                      state: { from: '/admin/designations' },
                    })
                  }
                >
                  <span className={`ik-row-icon-box${isOver ? ' is-warn' : ''}`}>
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
                      fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
                    <span className="ik-desig-bar-track" aria-hidden="true">
                      <span
                        className={`ik-desig-bar-fill${isOver ? ' is-warn' : utilPct >= 85 ? ' is-good' : ''}`}
                        style={{ width: `${Math.max(utilPct > 0 ? 4 : 0, utilPct)}%` }}
                      />
                    </span>
                  </span>
                  <span className="ik-row-right">
                    <span className="ik-row-amount">{item.count ?? 0}</span>
                    <span className={`ik-row-cap${isOver ? ' is-warn' : ''}`}>
                      {isOver ? `Over ${Math.abs(remHrs)}h` : `${remHrs}h left`}
                    </span>
                  </span>
                  <span className="ik-row-chevron" aria-hidden="true">›</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export default DesignationsOverviewPage;
