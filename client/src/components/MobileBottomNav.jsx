import React, { useRef, useState, useEffect, useCallback } from 'react';
import './MobileBottomNav.css';

const MobileBottomNav = ({
  items = [],
  activeKey = '',
  onSelect,
  userName = '',
  profileBadgeDot = false,
}) => {
  const railRef = useRef(null);
  const itemRefs = useRef({});
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollArrows = useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 6);
    setCanScrollRight(maxScroll > 6 && el.scrollLeft < maxScroll - 6);
  }, []);

  useEffect(() => {
    updateScrollArrows();
    const el = railRef.current;
    if (!el) return;

    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateScrollArrows);
      ro.observe(el);
    }
    window.addEventListener('resize', updateScrollArrows);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', updateScrollArrows);
    };
  }, [updateScrollArrows, items.length]);

  useEffect(() => {
    const activeEl = itemRefs.current[activeKey];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [activeKey]);

  const slideRail = (delta) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const initials = String(userName || 'U')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || 'U';

  if (!items.length) return null;

  return (
    <nav className="mbn-dock-wrap" aria-label="Mobile quick navigation">
      <div className="mbn-pill">
        {canScrollLeft && (
          <button
            type="button"
            className="mbn-arrow-btn mbn-arrow-left"
            onClick={() => slideRail(-165)}
            aria-label="Slide menu left"
            title="Previous menu items"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
        )}

        <div
          ref={railRef}
          className="mbn-scroll-rail"
          onScroll={updateScrollArrows}
        >
          {items.map((item) => {
            const isActive = activeKey === item.key;
            return (
              <button
                key={item.key}
                ref={(node) => {
                  if (node) itemRefs.current[item.key] = node;
                }}
                type="button"
                className={`mbn-item${isActive ? ' active' : ''}`}
                onClick={() => onSelect && onSelect(item)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={item.fullLabel || item.label}
                title={item.fullLabel || item.label}
              >
                <span className="mbn-icon-wrap">
                  {item.isProfile ? (
                    <span className="mbn-avatar">{initials}</span>
                  ) : (
                    item.icon
                  )}
                  {(item.hasDot || (item.isProfile && profileBadgeDot)) && (
                    <span className="mbn-status-dot" />
                  )}
                </span>
                <span className="mbn-label">{item.mobileLabel || item.label}</span>
              </button>
            );
          })}
        </div>

        {canScrollRight && (
          <button
            type="button"
            className="mbn-arrow-btn mbn-arrow-right"
            onClick={() => slideRail(165)}
            aria-label="Slide menu right"
            title="Next menu items"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        )}
      </div>
    </nav>
  );
};

export default MobileBottomNav;
