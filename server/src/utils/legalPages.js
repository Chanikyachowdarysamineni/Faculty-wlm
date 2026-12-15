'use strict';

const EFFECTIVE_DATE = 'December 15, 2026';

const renderLegalHtml = (type = 'privacy') => {
  const isPrivacy = type !== 'terms';
  const title = isPrivacy ? 'Privacy Policy — CSE Faculty Work' : 'Terms & Conditions — CSE Faculty Work';

  const body = isPrivacy
    ? `
      <p>This Privacy Policy explains how <strong>CSE Faculty Work</strong> (<code>com.vignan.csefaculty</code>), built for the Department of Computer Science &amp; Engineering at Vignan's Foundation for Science, Technology &amp; Research (VFSTR), handles user data across the Android app and web portal.</p>
      <h2>1. Information We Collect</h2>
      <ul>
        <li><strong>Institutional Account Data:</strong> Employee ID, full name, institutional email address, mobile number, designation, and department.</li>
        <li><strong>Academic Workload &amp; Preferences:</strong> Course assignments, L/T/P/C hours, section allocations, and course preference submissions.</li>
        <li><strong>Authentication &amp; Session Tokens:</strong> JWT session tokens stored locally on your device, OTP tokens, and password-reset tokens.</li>
        <li><strong>User-Initiated Exports:</strong> CSV, Excel, PDF, and Workload Form files exported by you are saved to your device storage (<code>Downloads/CSE Faculty Work/</code>) or shared using the Android system share sheet.</li>
      </ul>
      <h2>2. How We Use Information</h2>
      <ul>
        <li>Authenticate authorized faculty and administrators via password or institutional email OTP.</li>
        <li>Manage workload assignments, course preferences, allocations, and reporting.</li>
        <li>Send transactional authentication emails (OTP verification and password reset alerts).</li>
      </ul>
      <h2>3. Data Sharing &amp; Third-Party Tracking</h2>
      <p>We do <strong>not</strong> sell or rent personal data and do <strong>not</strong> include third-party advertising or ad-tracking SDKs. All traffic is transmitted over encrypted HTTPS between the app and the institutional backend.</p>
      <h2>4. Data Security &amp; Retention</h2>
      <p>Passwords are stored with salted cryptographic hashing, and role-based access controls protect administrative operations. Academic records are retained for institutional administration; data correction or removal requests can be submitted to the Department of CSE Administrator.</p>
      <h2>5. Children's Privacy</h2>
      <p>This application is intended solely for university faculty, teaching staff, and authorized administrators and is not directed at children under 13 years of age.</p>
      <h2>6. Contact</h2>
      <p>Contact the Department of CSE Workload Administrator or visit <a href="https://my-profile-ruby-eta.vercel.app/" target="_blank" rel="noopener noreferrer">my-profile-ruby-eta.vercel.app</a>.</p>
    `
    : `
      <p>By using <strong>CSE Faculty Work</strong> (<code>com.vignan.csefaculty</code>), you agree to these Terms &amp; Conditions governing institutional use of the Faculty Workload Management System.</p>
      <h2>1. Authorized Use</h2>
      <p>This platform is restricted to authorized faculty members, teaching staff, and administrators of the Department of CSE (VFSTR) for managing course preferences, allocations, and weekly teaching workloads.</p>
      <h2>2. Account Security</h2>
      <ul>
        <li>Users must safeguard login credentials and one-time passcodes (OTP).</li>
        <li>Only one active login session is permitted per account at a time.</li>
        <li>Default credentials should be updated when prompted.</li>
      </ul>
      <h2>3. Acceptable Use</h2>
      <p>Users agree not to attempt unauthorized access, manipulate administrative APIs, or misuse exported institutional reports.</p>
      <h2>4. Governance &amp; Updates</h2>
      <p>Department administrators manage academic periods, capacities, and final workload approvals. Continued use following policy updates indicates acceptance of the updated terms.</p>
      <h2>5. Contact</h2>
      <p>Contact the Department of CSE Administrator or visit <a href="https://my-profile-ruby-eta.vercel.app/" target="_blank" rel="noopener noreferrer">my-profile-ruby-eta.vercel.app</a>.</p>
    `;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f4f7ff; color: #1e293b; line-height: 1.65; }
    header { background: linear-gradient(135deg, #090e22 0%, #152254 60%, #1e2d6b 100%); color: #fff; padding: 28px 20px; }
    .wrap { max-width: 820px; margin: 0 auto; }
    header h1 { margin: 0 0 6px; font-size: 24px; }
    header p { margin: 0; font-size: 13px; color: #c7d2fe; }
    nav { margin-top: 14px; display: flex; gap: 10px; flex-wrap: wrap; }
    nav a { color: #fff; text-decoration: none; font-size: 12.5px; font-weight: 600; padding: 6px 12px; border-radius: 999px; background: rgba(255,255,255,0.12); }
    nav a.active { background: linear-gradient(135deg, #6366f1, #3b82f6); }
    main { max-width: 820px; margin: 20px auto 40px; padding: 0 16px; }
    .card { background: #fff; border: 1px solid #dbe4f3; border-radius: 16px; padding: 24px; box-shadow: 0 8px 24px rgba(15,23,42,0.06); }
    h2 { font-size: 16px; color: #0f172a; margin: 20px 0 8px; }
    ul { margin: 0 0 10px; padding-left: 20px; color: #475569; }
    p { color: #475569; }
    code { background: #eef2ff; color: #4338ca; padding: 2px 6px; border-radius: 6px; font-size: 12.5px; }
    a { color: #4f46e5; font-weight: 600; }
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <h1>${isPrivacy ? 'Privacy Policy' : 'Terms &amp; Conditions'}</h1>
      <p>CSE Faculty Work (com.vignan.csefaculty) &middot; Effective Date: ${EFFECTIVE_DATE}</p>
      <nav>
        <a href="/privacy-policy" class="${isPrivacy ? 'active' : ''}">Privacy Policy</a>
        <a href="/terms" class="${!isPrivacy ? 'active' : ''}">Terms &amp; Conditions</a>
      </nav>
    </div>
  </header>
  <main>
    <div class="card">${body}</div>
  </main>
</body>
</html>`;
};

module.exports = { renderLegalHtml };
