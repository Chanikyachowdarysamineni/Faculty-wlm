import React, { useState, useEffect } from 'react';
import './MobileBottomNav.css';

const GridMenuIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
  </svg>
);

const PlusFabIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

const ACCENT_CLASSES = [
  'nm-tile-cobalt',
  'nm-tile-indigo',
  'nm-tile-emerald',
  'nm-tile-amber',
  'nm-tile-sky',
  'nm-tile-rose',
  'nm-tile-violet',
  'nm-tile-teal',
];

const MobileBottomNav = ({
  items = [],
  primaryKeys = null,
  activeKey = '',
  onSelect,
  showFab = true,
  fabKey = 'workload',
  onFabClick = null,
  fabLabel = 'Open Workload',
  roleLabel = '',
  userName = '',
  userEmpId = '',
  canSwitchRole = false,
  onSwitchRole,
  onLogout,
  periodLabel = '',
  onOpenPeriodSheet,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);

  // Close open sheet on Escape key
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  // Lock background scroll while sheet is open
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    if (menuOpen) {
      document.body.classList.add('inkora-sheet-open');
    } else {
      document.body.classList.remove('inkora-sheet-open');
    }
    return () => document.body.classList.remove('inkora-sheet-open');
  }, [menuOpen]);

  if (!items.length) return null;

  // Primary bar tabs (3 tabs + Menu (+ optional center FAB for Admin))
  const primaryTabs = (() => {
    if (Array.isArray(primaryKeys) && primaryKeys.length > 0) {
      const matched = primaryKeys
        .map((k) => items.find((item) => item.key === k))
        .filter(Boolean);
      if (matched.length >= 3) return matched.slice(0, 3);
    }
    return items.slice(0, 3);
  })();

  const leftTabs = primaryTabs.slice(0, 2);
  const rightTab = primaryTabs[2] || null;
  const isFabActive = showFab && fabKey && activeKey === fabKey && !menuOpen;
  const isMenuRouteActive = !primaryTabs.some((t) => t.key === activeKey) && !isFabActive;

  const handleSelectItem = (item) => {
    setMenuOpen(false);
    if (onSelect) onSelect(item);
  };

  const renderNavBtn = (item) => {
    if (!item) return null;
    const isActive = activeKey === item.key && !menuOpen;
    return (
      <button
        key={item.key}
        type="button"
        className={`ik-nav-btn${isActive ? ' active' : ''}`}
        onClick={() => handleSelectItem(item)}
        aria-current={isActive ? 'page' : undefined}
        aria-label={item.fullLabel || item.label}
      >
        <span className="ik-nav-icon">
          {item.icon}
          {item.hasDot && <span className="ik-nav-dot" />}
        </span>
        <span className="ik-nav-label">{item.mobileLabel || item.label}</span>
      </button>
    );
  };

  const menuButton = (
    <button
      key="__menu__"
      type="button"
      className={`ik-nav-btn${menuOpen || isMenuRouteActive ? ' active' : ''}`}
      onClick={() => setMenuOpen((v) => !v)}
      aria-label="All features menu"
      aria-expanded={menuOpen}
    >
      <span className="ik-nav-icon">
        <GridMenuIcon />
      </span>
      <span className="ik-nav-label">Menu</span>
    </button>
  );

  return (
    <>
      <nav className="ik-bottom-nav" aria-label="Mobile app navigation">
        {showFab ? (
          <div className="ik-bottom-nav-inner">
            <div className="ik-nav-group">
              {leftTabs.map(renderNavBtn)}
            </div>

            <div className="ik-fab-slot">
              <button
                type="button"
                className={`ik-fab-btn${isFabActive ? ' active' : ''}`}
                onClick={() => {
                  setMenuOpen(false);
                  if (onFabClick) {
                    onFabClick();
                  } else {
                    setMenuOpen(true);
                  }
                }}
                aria-label={fabLabel}
                aria-current={isFabActive ? 'page' : undefined}
                title={fabLabel}
              >
                <PlusFabIcon />
              </button>
            </div>

            <div className="ik-nav-group">
              {renderNavBtn(rightTab)}
              {menuButton}
            </div>
          </div>
        ) : (
          <div className="ik-bottom-nav-inner ik-bottom-nav-4col">
            {primaryTabs.map(renderNavBtn)}
            {menuButton}
          </div>
        )}
      </nav>

      {/* ── Role-Based Complete Feature Hub Sheet (Menu Button) ── */}
      {menuOpen && (
        <div className="ik-sheet-backdrop" onClick={() => setMenuOpen(false)}>
          <div
            className="ik-sheet ik-sheet-tall"
            role="dialog"
            aria-modal="true"
            aria-label="App feature menu"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ik-sheet-handle" />
            <div className="ik-sheet-header">
              <div>
                <h3 className="ik-sheet-title">{roleLabel || 'Workspace Features'}</h3>
                <p className="ik-sheet-sub">
                  {userName ? `${userName}${userEmpId ? ` · ID ${userEmpId}` : ''}` : 'Tap any module to open'}
                </p>
              </div>
              <button type="button" className="ik-sheet-close" onClick={() => setMenuOpen(false)} aria-label="Close menu">
                ✕
              </button>
            </div>

            {periodLabel && (
              <button
                type="button"
                className="ik-sheet-period-banner"
                onClick={() => {
                  setMenuOpen(false);
                  if (onOpenPeriodSheet) onOpenPeriodSheet();
                }}
              >
                <span className="ik-sheet-period-left">
                  <span className="ik-dot-live" />
                  <span>Active Period: <strong>{periodLabel}</strong></span>
                </span>
                {onOpenPeriodSheet && <span className="ik-sheet-period-cta">Change ›</span>}
              </button>
            )}

            <div className="ik-menu-grid">
              {items.map((item, idx) => {
                const isActive = activeKey === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`ik-menu-tile${isActive ? ' active' : ''}`}
                    onClick={() => handleSelectItem(item)}
                  >
                    <span className={`ik-menu-tile-icon ${ACCENT_CLASSES[idx % ACCENT_CLASSES.length]}`}>
                      {item.icon}
                      {item.hasDot && <span className="ik-tile-dot" />}
                    </span>
                    <span className="ik-menu-tile-label">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {(canSwitchRole || onLogout) && (
              <div className="ik-sheet-footer-actions">
                {canSwitchRole && onSwitchRole && (
                  <button
                    type="button"
                    className="ik-sheet-sec-btn"
                    onClick={() => {
                      setMenuOpen(false);
                      onSwitchRole();
                    }}
                  >
                    ⇄ Switch Role
                  </button>
                )}
                {onLogout && (
                  <button
                    type="button"
                    className="ik-sheet-danger-btn"
                    onClick={() => {
                      setMenuOpen(false);
                      onLogout();
                    }}
                  >
                    Sign Out
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default MobileBottomNav;
