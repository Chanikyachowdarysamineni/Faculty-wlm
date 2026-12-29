import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { useMobileExperience } from '../utils/mobileApp';
import MobileAppTopBar from '../components/MobileAppTopBar';
import './AboutDeveloperPage.css';

const DEVELOPER_LINKS = [
  {
    key: 'portfolio',
    title: 'Developer Portfolio',
    subtitle: 'my-profile-ruby-eta.vercel.app',
    href: 'https://my-profile-ruby-eta.vercel.app/',
    tone: 'is-indigo',
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      </svg>
    ),
  },
  {
    key: 'github',
    title: 'GitHub Profile',
    subtitle: 'github.com/Chanikyachowdarysamineni',
    href: 'https://github.com/Chanikyachowdarysamineni',
    tone: 'is-slate',
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22" />
      </svg>
    ),
  },
];

const AboutDeveloperPage = () => {
  const navigate = useNavigate();
  const isMobile = useMobileExperience();
  const { currentUser, isAuthenticated, onLogout } = useAuth();
  const publicUrl = process.env.PUBLIC_URL || '';

  const isAdmin = Boolean(
    currentUser?.role === 'admin' ||
    currentUser?.role === 'Admin' ||
    currentUser?.canAccessAdmin
  );

  const handleBack = () => {
    navigate(isAuthenticated ? '/dashboard' : '/login');
  };

  return (
    <div className="adp-page">
      {isMobile && isAuthenticated ? (
        <MobileAppTopBar
          title="About Developer"
          subtitle="CSE Faculty Work · v1.0.6"
          user={currentUser}
          isAdmin={isAdmin}
          onBack={handleBack}
          backLabel="Back to Dashboard"
          onOpenProfile={() => navigate('/profile')}
          onLogout={onLogout}
        />
      ) : (
        <header className="adp-topbar">
          <div className="adp-topbar-inner">
            <button type="button" className="adp-back-btn" onClick={handleBack}>
              <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="15 18 9 12 15 6" />
              </svg>
              <span>{isAuthenticated ? 'Back to Dashboard' : 'Back to Sign In'}</span>
            </button>
            <div className="adp-app-chip">
              <img src={`${publicUrl}/logo.webp`} alt="CSE Logo" className="adp-chip-logo" />
              <span>CSE Faculty Work</span>
            </div>
          </div>
        </header>
      )}

      <main className="adp-main">
        {/* Hero Developer Card */}
        <section className="adp-hero-card">
          <div className="adp-hero-glow" aria-hidden="true" />
          <div className="adp-avatar-ring">
            <img
              src={`${publicUrl}/developer.webp`}
              alt="Chanikya Chowdary Samineni"
              className="adp-avatar-img"
              width="124"
              height="124"
            />
            <span className="adp-verified-badge" title="Verified Application Developer" aria-hidden="true">
              ✓
            </span>
          </div>

          <h1 className="adp-name">Chanikya Chowdary Samineni</h1>
          <div className="adp-designation-pill">Application Developer</div>
          <p className="adp-bio">
            Designed &amp; engineered the <strong>CSE Faculty Work (FWMS)</strong> web portal and native Android experience for the Department of Computer Science &amp; Engineering, VFSTR.
          </p>
        </section>

        {/* Configured Portfolio & Professional Links */}
        <section className="adp-section-card" aria-label="Portfolio and Professional Profiles">
          <div className="adp-section-head">
            <h2 className="adp-section-title">Portfolio &amp; Profiles</h2>
            <span className="adp-section-badge">Verified Links</span>
          </div>

          <div className="adp-link-list">
            {DEVELOPER_LINKS.map((item) => (
              <a
                key={item.key}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="adp-link-row"
              >
                <span className={`adp-link-icon ${item.tone}`}>{item.icon}</span>
                <span className="adp-link-text">
                  <span className="adp-link-title">{item.title}</span>
                  <span className="adp-link-sub">{item.subtitle}</span>
                </span>
                <span className="adp-link-arrow" aria-hidden="true">↗</span>
              </a>
            ))}
          </div>
        </section>

        {/* App Metadata Card */}
        <section className="adp-section-card" aria-label="Application Information">
          <div className="adp-section-head">
            <h2 className="adp-section-title">Application Info</h2>
          </div>

          <div className="adp-meta-grid">
            <div className="adp-meta-tile">
              <span className="adp-meta-label">App Name</span>
              <span className="adp-meta-val">CSE Faculty Work</span>
            </div>
            <div className="adp-meta-tile">
              <span className="adp-meta-label">Package ID</span>
              <span className="adp-meta-val adp-mono">com.vignan.csefaculty</span>
            </div>
            <div className="adp-meta-tile">
              <span className="adp-meta-label">Release</span>
              <span className="adp-meta-val">v1.0.6</span>
            </div>
            <div className="adp-meta-tile">
              <span className="adp-meta-label">Department</span>
              <span className="adp-meta-val">CSE · VFSTR</span>
            </div>
          </div>

          <div className="adp-legal-links">
            <Link to="/privacy-policy" className="adp-legal-pill">Privacy Policy</Link>
            <Link to="/terms" className="adp-legal-pill">Terms &amp; Conditions</Link>
          </div>
        </section>
      </main>
    </div>
  );
};

export default AboutDeveloperPage;
