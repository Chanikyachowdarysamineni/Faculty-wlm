import React from 'react';
import { useNavigate, Link } from 'react-router-dom';

const EFFECTIVE_DATE = 'December 15, 2026';

const LegalPage = ({ type = 'privacy' }) => {
  const navigate = useNavigate();
  const isPrivacy = type !== 'terms';

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  return (
    <div
      style={{
        minHeight: '100dvh',
        background: 'linear-gradient(180deg, #eef2ff 0%, #f8fafc 45%, #ffffff 100%)',
        paddingBottom: '48px',
        fontFamily: 'Poppins, system-ui, -apple-system, sans-serif',
        color: '#1e293b',
      }}
    >
      {/* Header Banner */}
      <header
        style={{
          background: 'linear-gradient(135deg, #090e22 0%, #152254 60%, #1e2d6b 100%)',
          color: '#ffffff',
          padding: '16px 18px 20px',
          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.2)',
        }}
      >
        <div style={{ maxWidth: '860px', margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '12px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleBack}
              style={{
                background: 'rgba(255,255,255,0.12)',
                color: '#ffffff',
                border: '1px solid rgba(255,255,255,0.22)',
                borderRadius: '10px',
                padding: '7px 14px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              ← Back
            </button>
            <div style={{ display: 'flex', gap: '8px' }}>
              <Link
                to="/privacy-policy"
                style={{
                  textDecoration: 'none',
                  padding: '6px 12px',
                  borderRadius: '999px',
                  fontSize: '12px',
                  fontWeight: 600,
                  background: isPrivacy ? 'linear-gradient(135deg, #6366f1, #3b82f6)' : 'rgba(255,255,255,0.1)',
                  color: '#ffffff',
                }}
              >
                Privacy Policy
              </Link>
              <Link
                to="/terms"
                style={{
                  textDecoration: 'none',
                  padding: '6px 12px',
                  borderRadius: '999px',
                  fontSize: '12px',
                  fontWeight: 600,
                  background: !isPrivacy ? 'linear-gradient(135deg, #6366f1, #3b82f6)' : 'rgba(255,255,255,0.1)',
                  color: '#ffffff',
                }}
              >
                Terms &amp; Conditions
              </Link>
            </div>
          </div>
          <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 700, letterSpacing: '-0.02em' }}>
            {isPrivacy ? 'Privacy Policy' : 'Terms & Conditions'}
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#c7d2fe' }}>
            CSE Faculty Work (com.vignan.csefaculty) &middot; Effective Date: {EFFECTIVE_DATE}
          </p>
        </div>
      </header>

      {/* Main Document Card */}
      <main style={{ maxWidth: '860px', margin: '18px auto 0', padding: '0 14px' }}>
        <div
          style={{
            background: '#ffffff',
            borderRadius: '18px',
            border: '1px solid #dbe4f3',
            padding: '22px 20px',
            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.06)',
            lineHeight: 1.65,
            fontSize: '14px',
          }}
        >
          {isPrivacy ? (
            <>
              <p style={{ marginTop: 0, color: '#475569' }}>
                This Privacy Policy describes how <strong>CSE Faculty Work</strong> (<code>com.vignan.csefaculty</code>),
                developed for the Department of Computer Science &amp; Engineering at Vignan&apos;s Foundation for
                Science, Technology &amp; Research (VFSTR), collects, uses, and protects user information across the
                Android mobile application and web portal.
              </p>

              <h2 style={sectionHeadStyle}>1. Information We Collect</h2>
              <ul style={listStyle}>
                <li>
                  <strong>Institutional Account Information:</strong> Employee ID, full name, institutional email
                  address, mobile number, designation, and department provided or managed by authorized administrators.
                </li>
                <li>
                  <strong>Academic Workload &amp; Preference Data:</strong> Course teaching assignments (Lecture, Tutorial,
                  Practical hours and credits), section allocations, and semester course preference submissions.
                </li>
                <li>
                  <strong>Authentication &amp; Session Security Data:</strong> Encrypted authentication tokens (stored
                  locally on your device to keep you signed in), one-time passcodes (OTP), and password-reset tokens.
                </li>
                <li>
                  <strong>User-Initiated Exports:</strong> When you export reports (CSV, Excel, PDF, or Workload Forms),
                  the generated files are saved locally in <code>Downloads/CSE Faculty Work/</code> or shared directly via
                  Android&apos;s system share sheet under your control.
                </li>
              </ul>

              <h2 style={sectionHeadStyle}>2. How We Use Your Information</h2>
              <ul style={listStyle}>
                <li>Authenticate faculty members and departmental administrators securely (Password &amp; Email OTP).</li>
                <li>Manage faculty course preferences, section allocations, workload balancing, and academic reporting.</li>
                <li>Send transactional account emails (login OTP verification and password reset notifications).</li>
                <li>Maintain audit integrity and prevent unauthorized duplicate active sessions.</li>
              </ul>

              <h2 style={sectionHeadStyle}>3. Data Sharing &amp; Third-Party Services</h2>
              <p style={{ color: '#475569' }}>
                <strong>CSE Faculty Work</strong> does <strong>not</strong> sell, rent, or trade your personal data, and
                does <strong>not</strong> display third-party advertisements or ad-tracking SDKs. Data is transmitted over
                encrypted HTTPS strictly between the application and the official institutional API backend for
                departmental administration.
              </p>

              <h2 style={sectionHeadStyle}>4. Data Security &amp; Retention</h2>
              <ul style={listStyle}>
                <li>All API communications use HTTPS/TLS encryption in transit.</li>
                <li>Passwords are stored using salted cryptographic hashing, and access is strictly role-restricted (Admin / Faculty).</li>
                <li>Academic workload records are retained for institutional administration. Faculty or staff may request data updates or account removal through the Department of CSE Administrator.</li>
              </ul>

              <h2 style={sectionHeadStyle}>5. Children&apos;s Privacy</h2>
              <p style={{ color: '#475569' }}>
                This application is intended solely for university faculty members, teaching staff, and authorized
                academic administrators. It is not directed at children under 13 years of age.
              </p>

              <h2 style={sectionHeadStyle}>6. Contact &amp; Developer Support</h2>
              <p style={{ marginBottom: 0, color: '#475569' }}>
                For privacy questions, corrections, or data deletion requests, contact your Department of CSE Workload
                Administrator or visit the developer portal at{' '}
                <a href="https://my-profile-ruby-eta.vercel.app/" target="_blank" rel="noopener noreferrer" style={{ color: '#4f46e5', fontWeight: 600 }}>
                  my-profile-ruby-eta.vercel.app
                </a>.
              </p>
            </>
          ) : (
            <>
              <p style={{ marginTop: 0, color: '#475569' }}>
                By accessing or using <strong>CSE Faculty Work</strong> (<code>com.vignan.csefaculty</code>), you agree
                to comply with these Terms &amp; Conditions governing institutional use of the Faculty Workload Management System.
              </p>

              <h2 style={sectionHeadStyle}>1. Authorized Institutional Use</h2>
              <p style={{ color: '#475569' }}>
                This application is provided for authorized faculty members, teaching assistants, and departmental
                administrators of the Department of Computer Science &amp; Engineering (VFSTR) to manage course
                preferences, section allocations, and weekly teaching workloads.
              </p>

              <h2 style={sectionHeadStyle}>2. Account Responsibilities</h2>
              <ul style={listStyle}>
                <li>You are responsible for safeguarding your login credentials, custom password, and OTP verification codes.</li>
                <li>Only one active session per account is permitted at a time; logging in from a new device invalidates the prior session for security.</li>
                <li>Default passwords (initial mobile number credentials) should be updated promptly when prompted.</li>
              </ul>

              <h2 style={sectionHeadStyle}>3. Acceptable Use &amp; Restrictions</h2>
              <ul style={listStyle}>
                <li>Users must submit accurate preference selections and maintain integrity of academic workload entries.</li>
                <li>Unauthorized attempts to bypass authentication, probe administrative endpoints, or reverse-engineer system APIs are prohibited.</li>
                <li>Exported reports (CSV, Excel, PDF) contain institutional scheduling data and should be handled responsibly in accordance with university guidelines.</li>
              </ul>

              <h2 style={sectionHeadStyle}>4. Administrative Authority &amp; Accuracy</h2>
              <p style={{ color: '#475569' }}>
                Departmental administrators retain authority to open or close preference windows, configure academic years
                and semesters, adjust faculty workload capacities, and finalize course allocations. While the application
                calculates workload hours automatically from configured curriculum rules, final schedules are governed by
                official departmental approval.
              </p>

              <h2 style={sectionHeadStyle}>5. Service Availability &amp; Changes</h2>
              <p style={{ color: '#475569' }}>
                Features, schedules, and policies may be updated periodically to support institutional workflows and
                security standards. Continued use of the application after updates constitutes acceptance of the revised terms.
              </p>

              <h2 style={sectionHeadStyle}>6. Support</h2>
              <p style={{ marginBottom: 0, color: '#475569' }}>
                For technical assistance or administrative inquiries, reach out to the CSE Department Administrator or visit{' '}
                <a href="https://my-profile-ruby-eta.vercel.app/" target="_blank" rel="noopener noreferrer" style={{ color: '#4f46e5', fontWeight: 600 }}>
                  my-profile-ruby-eta.vercel.app
                </a>.
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  );
};

const sectionHeadStyle = {
  fontSize: '15.5px',
  fontWeight: 700,
  color: '#0f172a',
  marginTop: '20px',
  marginBottom: '8px',
};

const listStyle = {
  margin: '0 0 8px',
  paddingLeft: '20px',
  color: '#475569',
};

export default LegalPage;
