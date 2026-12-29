/**
 * AdminDashboard.jsx
 * 
 * Admin-only dashboard accessible to users with admin role
 * Shows admin-specific features and management options
 * Fully responsive with mobile sidebar toggle
 */

import React, { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import { useAcademicPeriod } from './AcademicPeriodContext';
import GlobalPeriodSelector from './components/GlobalPeriodSelector';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import LoadingIndicator from './LoadingIndicator';
import MobileBottomNav from './components/MobileBottomNav';
import MobileAppTopBar from './components/MobileAppTopBar';
import { InkoraAdminOverview } from './components/InkoraOverview';

const AdminManagement = lazy(() => import('./components/AdminManagement'));
const DesignationManagementModal = lazy(() => import('./components/DesignationManagementModal'));
import { authJsonHeaders } from './utils/apiFetchAll';
import API from './config';
import { useSharedData } from './DataContext';
import { useMobileExperience } from './utils/mobileApp';
import './Dashboard.css';

const AdminDashboard = () => {
  const { currentUser, onLogout } = useAuth();
  const navigate = useNavigate();
  const isMobile = useMobileExperience();
  const { selectedAcademicYear, selectedSemester } = useAcademicPeriod();
  const [activeTab, setActiveTab] = useState('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const handleLogout = () => {
    onLogout();
    navigate('/login');
  };

  // Close sidebar when a nav item is clicked on mobile/tablet
  const handleNavClick = (tab, path) => {
    setActiveTab(tab);
    setSidebarOpen(false);
    if (path) navigate(path);
  };

  // Close sidebar when clicking overlay on mobile
  const handleSidebarOverlayClick = () => {
    setSidebarOpen(false);
  };

  // Close sidebar on Escape key or screen resize to desktop
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        setSidebarOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && sidebarOpen) {
        setSidebarOpen(false);
      }
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [sidebarOpen]);

  // Redirect to login if not authenticated or not admin
  if (!currentUser) {
    navigate('/login', { replace: true });
    return null;
  }

  if (currentUser.role !== 'admin' && currentUser.role !== 'Admin') {
    navigate('/', { replace: true });
    return null;
  }

  const publicUrl = process.env.PUBLIC_URL || '';

  const adminDockItems = [
    {
      key: 'overview',
      label: 'Overview',
      mobileLabel: 'Home',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" />
          <rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" />
        </svg>
      ),
    },
    {
      key: 'faculty',
      path: '/faculty',
      label: 'Manage Faculty',
      mobileLabel: 'Faculty',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      ),
    },
    {
      key: 'courses',
      path: '/courses',
      label: 'Manage Courses',
      mobileLabel: 'Courses',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
        </svg>
      ),
    },
    {
      key: 'workload',
      path: '/workload',
      label: 'Workload Management',
      mobileLabel: 'Workload',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="3" width="20" height="14" rx="2" ry="2" /><line x1="8" y1="21" x2="16" y2="21" /><line x1="12" y1="17" x2="12" y2="21" />
        </svg>
      ),
    },
    {
      key: 'capacity',
      path: '/capacity',
      label: 'Capacity Management',
      mobileLabel: 'Capacity',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
        </svg>
      ),
    },
    {
      key: 'sections',
      path: '/sections',
      label: 'Section Management',
      mobileLabel: 'Sections',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="8" cy="5" r="3" /><path d="M11 7H21M11 12H21M11 17H21" /><circle cx="8" cy="12" r="3" /><circle cx="8" cy="19" r="3" />
        </svg>
      ),
    },
    {
      key: 'settings',
      path: '/settings',
      label: 'Settings',
      mobileLabel: 'Settings',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1.01 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      ),
    },
    {
      key: 'admin-management',
      label: 'Admin Management',
      mobileLabel: 'Admins',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
      ),
    },
    {
      key: 'designations',
      label: 'Manage Designations',
      mobileLabel: 'Roles',
      icon: (
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" /><line x1="7" y1="7" x2="7.01" y2="7" />
        </svg>
      ),
    },
  ];

  return (
    <div className="dashboard">
      {isMobile ? (
        <MobileAppTopBar
          title="Admin Portal"
          user={currentUser}
          isAdmin={true}
          canSwitchRole={Boolean(currentUser?.canAccessAdmin)}
          onSwitchRole={() => {
            try { sessionStorage.setItem('wlm_dash_mode', 'faculty'); } catch {}
            navigate('/');
          }}
          onOpenProfile={() => navigate('/profile')}
          onLogout={handleLogout}
        />
      ) : (
      <header className="dash-topbar">
        <button
          type="button"
          className={`sidebar-toggle-btn admin-mobile-toggle${sidebarOpen ? ' is-open' : ''}`}
          onClick={() => setSidebarOpen(prev => !prev)}
          aria-expanded={sidebarOpen}
          aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
          title={sidebarOpen ? 'Close menu' : 'Open menu'}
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
              <span className="dash-role-badge dash-role-admin">Admin Portal</span>
            </span>
          </div>
        </div>

        <div className="dash-topbar-right">
          <button
            className="dash-switch-btn"
            onClick={() => navigate('/')}
            title="Open Full Workspace"
          >
            Workspace
          </button>
          <button className="dash-logout-btn" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </header>
      )}

      <div className="dashboard-content">
        {/* Mobile sidebar overlay */}
        {sidebarOpen && (
          <div 
            className="sidebar-overlay open"
            onClick={handleSidebarOverlayClick}
          />
        )}

        <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
          <div className="sidebar-drawer-header">
            <span className="sidebar-drawer-title">Admin Menu</span>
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
            <h3 className="sidebar-title">Admin Panel</h3>
            
            <div className="nav-section">
              <button
                className={`nav-link ${activeTab === 'overview' ? 'active' : ''}`}
                onClick={() => handleNavClick('overview')}
              >
                📊 Overview
              </button>
              <button
                className={`nav-link ${activeTab === 'faculty' ? 'active' : ''}`}
                onClick={() => handleNavClick('faculty', '/faculty')}
              >
                👥 Manage Faculty
              </button>
              <button
                className={`nav-link ${activeTab === 'courses' ? 'active' : ''}`}
                onClick={() => handleNavClick('courses', '/courses')}
              >
                📚 Manage Courses
              </button>
              <button
                className={`nav-link ${activeTab === 'workload' ? 'active' : ''}`}
                onClick={() => handleNavClick('workload', '/workload')}
              >
                💼 Workload Management
              </button>
              <button
                className={`nav-link ${activeTab === 'capacity' ? 'active' : ''}`}
                onClick={() => handleNavClick('capacity', '/capacity')}
              >
                ⏱️ Capacity Management
              </button>

              <button
                className={`nav-link ${activeTab === 'sections' ? 'active' : ''}`}
                onClick={() => handleNavClick('sections', '/sections')}
              >
                🎓 Section Management
              </button>
              <button
                className={`nav-link ${activeTab === 'settings' ? 'active' : ''}`}
                onClick={() => handleNavClick('settings', '/settings')}
              >
                ⚙️ Settings
              </button>
              <button
                className={`nav-link ${activeTab === 'admin-management' ? 'active' : ''}`}
                onClick={() => handleNavClick('admin-management')}
              >
                🔐 Admin Management
              </button>
              <button
                className={`nav-link ${activeTab === 'designations' ? 'active' : ''}`}
                onClick={() => handleNavClick('designations')}
              >
                🏷️ Manage Designations
              </button>
            </div>
          </nav>

          <a
            href="https://my-profile-ruby-eta.vercel.app/"
            target="_blank"
            rel="noopener noreferrer"
            className="admin-sidebar-dev-widget"
            title="Developed by Chanikya Chowdary Samineni"
          >
            <img
              src={`${publicUrl}/developer.webp`}
              alt="Chanikya Chowdary Samineni"
              className="admin-sidebar-dev-avatar"
              width="32"
              height="32"
            />
            <span className="admin-sidebar-dev-info">
              <span className="admin-sidebar-dev-role">Developed by</span>
              <span className="admin-sidebar-dev-name">Chanikya Samineni</span>
            </span>
          </a>
        </aside>

        <main className="main-content">
          {activeTab === 'overview' && <AdminOverview user={currentUser} selectedSemester={selectedSemester} />}
          <Suspense fallback={<LoadingIndicator message="Loading view..." />}>
            {activeTab === 'admin-management' && <AdminManagement user={currentUser} />}
            {activeTab === 'designations' && (
               <div style={{ background: '#fff', padding: 'clamp(14px, 2.5vw, 24px)', borderRadius: '8px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}>
                 <h2 style={{ marginTop: 0, marginBottom: '20px', color: '#1e293b' }}>Manage Designations</h2>
                 <DesignationManagementModal onClose={() => handleNavClick('overview')} isStandalone={true} />
               </div>
            )}
          </Suspense>
        </main>
      </div>

      <MobileBottomNav
        items={[
          ...adminDockItems,
          { key: 'course-wise-workload', path: '/course-wise-workload', label: 'Course Plan', mobileLabel: 'Plan', icon: adminDockItems[2].icon },
          { key: 'course-loads', path: '/course-loads', label: 'Course Loads', mobileLabel: 'Loads', icon: adminDockItems[2].icon },
          { key: 'profile', path: '/profile', label: 'My Profile', mobileLabel: 'Profile', icon: adminDockItems[1].icon },
        ]}
        primaryKeys={['overview', 'faculty', 'courses']}
        activeKey={activeTab}
        onSelect={(item) => handleNavClick(item.key, item.path)}
        showFab={true}
        fabKey="workload"
        onFabClick={() => navigate('/workload')}
        fabLabel="Open Workload"
        roleLabel="Administrator Portal"
        userName={currentUser?.name}
        userEmpId={currentUser?.id || currentUser?.empId || ''}
        canSwitchRole={Boolean(currentUser?.canAccessAdmin)}
        onSwitchRole={() => {
          try { sessionStorage.setItem('wlm_dash_mode', 'faculty'); } catch {}
          navigate('/');
        }}
        onLogout={handleLogout}
        periodLabel={selectedAcademicYear ? `${selectedAcademicYear} · ${selectedSemester || 'ODD'}` : ''}
      />
    </div>
  );
};

/**
 * Admin Overview Card - Shows key admin information and quick actions
 */
const AdminOverview = ({ user }) => {
  const navigate = useNavigate();
  const isMobile = useMobileExperience();
  const { selectedAcademicYear, selectedSemester } = useAcademicPeriod();
  const [stats, setStats] = useState({ overloaded: [], pending: [], perfect: [], designationStats: [] });
  const [loading, setLoading] = useState(true);
  const [desigTab, setDesigTab] = useState('ALL'); // 'ALL', 'TA', 'FACULTY'

  // UI state for overview cards
  const [expandedCard, setExpandedCard] = useState(null); // 'overloaded', 'pending', 'perfect'

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const headers = authJsonHeaders();
        const params = new URLSearchParams();
        if (selectedAcademicYear) params.append('academicYear', selectedAcademicYear);
        if (selectedSemester) params.append('semester', selectedSemester);

        const res = await fetch(`${API}/deva/stats/dashboard-analytics?${params.toString()}`, { headers });
        const json = await res.json();
        if (json.success && json.data) {
          setStats({
            overloaded: json.data.overloaded || [],
            pending:    json.data.pending    || [],
            perfect:    json.data.perfect    || [],
            designationStats: json.data.designationStats || json.data.taDesignationStats || []
          });
        }
      } catch (err) {
        console.error('Error fetching dashboard analytics:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
    const handleReload = () => { fetchData(); };
    window.addEventListener('wlm:designations_reload', handleReload);
    return () => {
      window.removeEventListener('wlm:designations_reload', handleReload);
    };
  }, [selectedAcademicYear, selectedSemester]);

  const handleCardClick = (cardType) => {
    setExpandedCard(expandedCard === cardType ? null : cardType);
  };

  const getActiveList = () => {
    if (expandedCard === 'overloaded') return { title: 'Overloaded Faculty (Exceeding Capacity)', data: stats.overloaded, color: '#dc2626' };
    if (expandedCard === 'pending') return { title: 'Pending Faculty (Under Capacity)', data: stats.pending, color: '#eab308' };
    if (expandedCard === 'perfect') return { title: 'Perfectly Assigned Faculty', data: stats.perfect, color: '#16a34a' };
    return null;
  };

  const isTaDesignation = (name = '') => {
    const n = String(name || '').toLowerCase();
    return n.includes('teaching associate') || n.includes('teaching assistant') || n.includes('teaching instructor') || n.startsWith('ta');
  };

  const rawDesignations = stats.designationStats || [];
  const taDesignationsCount = rawDesignations.filter(d => isTaDesignation(d.designation || d.name)).length;
  const facultyDesignationsCount = rawDesignations.filter(d => !isTaDesignation(d.designation || d.name)).length;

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

  const activeList = getActiveList();

  const totalCap = useMemo(() => (rawDesignations || []).reduce((s, d) => s + (Number(d.totalCapacity) || 0), 0), [rawDesignations]);
  const totalAlloc = useMemo(() => (rawDesignations || []).reduce((s, d) => s + (Number(d.totalAllocated) || 0), 0), [rawDesignations]);
  const avgUtilPct = totalCap > 0 ? Math.round((totalAlloc / totalCap) * 100) : 0;

  if (isMobile) {
    return (
      <div className="admin-overview">
        <InkoraAdminOverview
          totalCapacity={totalCap}
          totalAllocated={totalAlloc}
          remainingCapacity={totalCap - totalAlloc}
          avgUtilPct={avgUtilPct}
          totalFaculty={(stats.overloaded.length + stats.pending.length + stats.perfect.length)}
          overloadedCount={stats.overloaded.length}
          pendingCount={stats.pending.length}
          perfectCount={stats.perfect.length}
          expandedCard={expandedCard}
          onToggleExpand={(cat) => handleCardClick(cat)}
          rawDesignations={rawDesignations}
          displayedDesignations={displayedDesignationStats}
          desigTab={desigTab}
          onChangeDesigTab={setDesigTab}
          taDesignationsCount={taDesignationsCount}
          facultyDesignationsCount={facultyDesignationsCount}
          onOpenDesignation={(desigId) => navigate(`/admin/designations/${desigId}`)}
          onOpenDesignationsPage={() => navigate('/admin/designations')}
          onNavigate={(path) => navigate(path)}
          loading={loading}
        />

        {activeList && (
          <div className="ik-expanded-panel">
            <div className="ik-expanded-head">
              <h3 style={{ color: activeList.color }}>{activeList.title} ({activeList.data.length})</h3>
              <button type="button" onClick={() => setExpandedCard(null)} aria-label="Close">✕</button>
            </div>
            {activeList.data.length === 0 ? (
              <div className="ik-grouped-empty">No faculty found in this category.</div>
            ) : (
              <div className="nm-card-list">
                {activeList.data.map((f) => (
                  <div key={f.empId} className="nm-card">
                    <div className="nm-card-head">
                      <div className="nm-card-title-wrap">
                        <h4 className="nm-card-title">{f.name}</h4>
                        <div className="nm-card-sub">
                          <span>ID: <strong>{f.empId}</strong></span>
                          <span>{f.designation}</span>
                        </div>
                      </div>
                    </div>
                    <div className="nm-metrics-grid cols-3">
                      <div className="nm-metric-tile">
                        <span className="nm-metric-label">Capacity</span>
                        <span className="nm-metric-val">{f.capacity}h</span>
                      </div>
                      <div className="nm-metric-tile">
                        <span className="nm-metric-label">Assigned</span>
                        <span className="nm-metric-val" style={{ color: activeList.color }}>{f.assignedHours}h</span>
                      </div>
                      <div className="nm-metric-tile">
                        <span className="nm-metric-label">Remaining</span>
                        <span className="nm-metric-val" style={{ color: f.pendingLoad < 0 ? '#dc2626' : f.pendingLoad > 0 ? '#ca8a04' : '#16a34a' }}>
                          {f.pendingLoad > 0 ? `+${f.pendingLoad}h` : `${f.pendingLoad}h`}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="admin-overview">
      <div className="welcome-card" style={{ marginBottom: '24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1 style={{ margin: 0 }}>Welcome, Admin {user?.name || 'Administrator'}!</h1>
          <p className="emp-id" style={{ marginTop: '4px' }}>Employee ID: {user?.id || user?.empId || ''}</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <GlobalPeriodSelector />
        </div>
      </div>

      {/* Analytics Cards */}
      <div className="admin-stats admin-kpi-grid">
        
        {/* Total Faculty Card */}
        <div 
          className="stat-card" 
          style={{ transition: 'all 0.2s', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}
        >
          <div className="stat-icon" style={{ background: '#eef0fd', color: '#6b74e8' }}>👥</div>
          <div className="stat-content">
            <h3 style={{ color: '#4338ca' }}>Total Faculty</h3>
            <p className="stat-value">{loading ? '...' : (stats.overloaded.length + stats.pending.length + stats.perfect.length)}</p>
            <p className="stat-desc">All Active Faculty in Period</p>
          </div>
        </div>

        {/* Overloaded Card */}
        <div 
          className="stat-card" 
          onClick={() => handleCardClick('overloaded')}
          style={{ cursor: 'pointer', border: expandedCard === 'overloaded' ? '2px solid #dc2626' : '1px solid transparent', transition: 'all 0.2s', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}
        >
          <div className="stat-icon" style={{ background: '#fee2e2', color: '#dc2626' }}>⚠️</div>
          <div className="stat-content">
            <h3 style={{ color: '#991b1b' }}>Overloaded</h3>
            <p className="stat-value">{loading ? '...' : stats.overloaded.length}</p>
            <p className="stat-desc">Assigned &gt; Capacity</p>
          </div>
        </div>

        {/* Pending Card */}
        <div 
          className="stat-card" 
          onClick={() => handleCardClick('pending')}
          style={{ cursor: 'pointer', border: expandedCard === 'pending' ? '2px solid #eab308' : '1px solid transparent', transition: 'all 0.2s', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}
        >
          <div className="stat-icon" style={{ background: '#fef9c3', color: '#ca8a04' }}>⏳</div>
          <div className="stat-content">
            <h3 style={{ color: '#854d0e' }}>Pending</h3>
            <p className="stat-value">{loading ? '...' : stats.pending.length}</p>
            <p className="stat-desc">Assigned &lt; Capacity</p>
          </div>
        </div>

        {/* Perfect Card */}
        <div 
          className="stat-card" 
          onClick={() => handleCardClick('perfect')}
          style={{ cursor: 'pointer', border: expandedCard === 'perfect' ? '2px solid #16a34a' : '1px solid transparent', transition: 'all 0.2s', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}
        >
          <div className="stat-icon" style={{ background: '#dcfce7', color: '#16a34a' }}>✅</div>
          <div className="stat-content">
            <h3 style={{ color: '#166534' }}>Perfect</h3>
            <p className="stat-value">{loading ? '...' : stats.perfect.length}</p>
            <p className="stat-desc">Assigned = Capacity</p>
          </div>
        </div>

      </div>

      {/* Dynamic Designation-Wise Workload & Capacity Section */}
      <div className="admin-desig-section">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
          <div>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#1e293b', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>🏛️</span> Designation-Wise Workload &amp; Capacity
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#64748b' }}>
              Database-driven cards for all active designations. Click any card to view detailed faculty assignments.
            </p>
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
        <div className="admin-desig-tabs">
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

        {/* Dynamic Designation Cards Grid */}
        {loading ? (
          <div className="admin-stats admin-desig-grid">
            {[1, 2, 3, 4, 5, 6].map(n => (
              <div key={n} className="stat-card admin-desig-skeleton">
                <div style={{ fontSize: '22px', marginBottom: '8px' }}>⏳</div>
                <div style={{ fontSize: '13px', color: '#64748b', fontWeight: 600 }}>Loading designation analytics...</div>
              </div>
            ))}
          </div>
        ) : displayedDesignationStats.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
            <div style={{ fontSize: '24px', marginBottom: '8px' }}>📋</div>
            <div style={{ fontWeight: 600 }}>No designations available in this category.</div>
          </div>
        ) : (
          <div className="admin-stats admin-desig-grid">
            {displayedDesignationStats.map((item) => {
              const desigId = item.id || item.designationId || item._id;
              const isTA = isTaDesignation(item.designation || item.name);
              const isOver = item.remainingCapacity < 0 || item.isOverloaded;
              const allocHrs = Number(item.totalAllocated ?? 0);
              const capHrs = Number(item.totalCapacity ?? 0);
              const utilPct = capHrs > 0 ? Math.min(100, Math.max(0, Math.round((allocHrs / capHrs) * 100))) : 0;
              const nativeApp = isMobile;
              return (
                <div
                  className={`stat-card admin-desig-item${isOver ? ' is-overloaded' : ''}`}
                  key={desigId || item.designation}
                  onClick={() => desigId && navigate(`/admin/designations/${desigId}`)}
                  style={{
                    cursor: 'pointer',
                    border: isOver ? '1.5px solid #fca5a5' : '1px solid #e2e8f0',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.transform = 'translateY(-3px)';
                    e.currentTarget.style.boxShadow = '0 6px 12px rgba(0, 0, 0, 0.08)';
                    e.currentTarget.style.borderColor = '#4f46e5';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.transform = 'none';
                    e.currentTarget.style.boxShadow = '0 2px 4px rgba(0, 0, 0, 0.05)';
                    e.currentTarget.style.borderColor = isOver ? '#fca5a5' : '#e2e8f0';
                  }}
                  title="Click to view full faculty list and workload details"
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: '10px', gap: '8px' }}>
                      <div>
                        <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 700, color: '#0f172a', lineHeight: 1.3 }}>
                          {item.designation || item.name}
                        </h3>
                        <span style={{ fontSize: '11px', color: isTA ? '#4338ca' : '#64748b', fontWeight: 500, background: isTA ? '#eef2ff' : '#f8fafc', padding: '2px 6px', borderRadius: '4px', display: 'inline-block', marginTop: '4px' }}>
                          {isTA ? 'TA / Instructor (R2-R4)' : 'Faculty Role'}
                        </span>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <span style={{ fontSize: '26px', fontWeight: 800, color: '#4f46e5', lineHeight: 1 }}>
                          {item.count}
                        </span>
                        <div style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>FACULTY</div>
                      </div>
                    </div>

                    <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '10px', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', textAlign: 'center' }}>
                      <div className="dash-desig-metric" style={{ background: '#f8fafc', padding: '6px 2px', borderRadius: '6px' }}>
                        <div style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 600 }}>Assigned</div>
                        <div style={{ fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>{allocHrs}h</div>
                      </div>
                      <div className="dash-desig-metric" style={{ background: '#f8fafc', padding: '6px 2px', borderRadius: '6px' }}>
                        <div style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 600 }}>Capacity</div>
                        <div style={{ fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>{capHrs}h</div>
                      </div>
                      <div className="dash-desig-metric" style={{ background: isOver ? '#fef2f2' : '#f0fdf4', padding: '6px 2px', borderRadius: '6px' }}>
                        <div style={{ fontSize: '10.5px', color: isOver ? '#b91c1c' : '#15803d', fontWeight: 600 }}>Remaining</div>
                        <div style={{ fontSize: '13px', fontWeight: 800, color: isOver ? '#dc2626' : item.remainingCapacity === 0 ? '#16a34a' : '#0284c7' }}>
                          {item.remainingCapacity}h
                        </div>
                      </div>
                    </div>
                  </div>

                  {nativeApp && (
                    <div className="nm-desig-bar-wrap" style={{ marginTop: '10px' }}>
                      <div className="nm-desig-bar-track">
                        <div
                          className={`nm-desig-bar-fill${isOver ? ' is-over' : ''}`}
                          style={{ width: `${utilPct}%` }}
                        />
                      </div>
                      <span className="nm-desig-pct">{utilPct}%</span>
                    </div>
                  )}

                  <div style={{ marginTop: '12px', paddingTop: '8px', borderTop: '1px solid #f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                    {isOver ? (
                      <span style={{ fontSize: '11px', color: '#dc2626', fontWeight: 700 }}>
                        ⚠ Over by {Math.abs(item.remainingCapacity)}h
                      </span>
                    ) : (
                      <span style={{ fontSize: '11px', color: '#16a34a', fontWeight: 600 }}>
                        ✓ Within Capacity
                      </span>
                    )}
                    <span style={{ fontSize: '11.5px', color: '#4f46e5', fontWeight: 600 }}>
                      View Details →
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Detailed Faculty List (Expanded) */}
      {activeList && (
        <div style={{ background: '#fff', padding: 'clamp(14px, 2.5vw, 20px)', borderRadius: '8px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderBottom: `2px solid ${activeList.color}`, paddingBottom: '12px', marginBottom: '16px' }}>
            <h3 style={{ margin: 0, color: activeList.color }}>{activeList.title} ({activeList.data.length})</h3>
            <button 
              onClick={() => setExpandedCard(null)}
              style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: '#6b7280', minWidth: '34px', minHeight: '34px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >×</button>
          </div>
          
          {activeList.data.length === 0 ? (
            <p style={{ color: '#6b7280', fontStyle: 'italic' }}>No faculty found in this category.</p>
          ) : isMobile ? (
            <div className="nm-card-list">
              {activeList.data.map((f) => (
                <div key={f.empId} className="nm-card">
                  <div className="nm-card-head">
                    <div className="nm-card-title-wrap">
                      <h4 className="nm-card-title">{f.name}</h4>
                      <div className="nm-card-sub">
                        <span>ID: <strong>{f.empId}</strong></span>
                        <span>{f.designation}</span>
                      </div>
                    </div>
                  </div>
                  <div className="nm-metrics-grid cols-3">
                    <div className="nm-metric-tile">
                      <span className="nm-metric-label">Capacity</span>
                      <span className="nm-metric-val">{f.capacity}h</span>
                    </div>
                    <div className="nm-metric-tile">
                      <span className="nm-metric-label">Assigned</span>
                      <span className="nm-metric-val" style={{ color: activeList.color }}>{f.assignedHours}h</span>
                    </div>
                    <div className="nm-metric-tile">
                      <span className="nm-metric-label">Remaining</span>
                      <span className="nm-metric-val" style={{ color: f.pendingLoad < 0 ? '#dc2626' : f.pendingLoad > 0 ? '#ca8a04' : '#16a34a' }}>
                        {f.pendingLoad > 0 ? `+${f.pendingLoad}h` : `${f.pendingLoad}h`}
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
                    <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>Emp ID</th>
                    <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>Name</th>
                    <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>Designation</th>
                    <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Capacity</th>
                    <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Assigned</th>
                    <th style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center' }}>Remaining</th>
                  </tr>
                </thead>
                <tbody>
                  {activeList.data.map((f, i) => (
                    <tr key={f.empId} style={{ background: i % 2 === 0 ? '#fff' : '#f9fafb' }}>
                      <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', fontWeight: 500 }}>{f.empId}</td>
                      <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>{f.name}</td>
                      <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb' }}>{f.designation}</td>
                      <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600 }}>{f.capacity}h</td>
                      <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600, color: activeList.color }}>{f.assignedHours}h</td>
                      <td style={{ padding: '12px', borderBottom: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600, color: f.pendingLoad < 0 ? '#dc2626' : f.pendingLoad > 0 ? '#ca8a04' : '#16a34a' }}>
                        {f.pendingLoad > 0 ? `+${f.pendingLoad}h` : `${f.pendingLoad}h`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default AdminDashboard;
