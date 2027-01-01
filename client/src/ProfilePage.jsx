import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import './ProfilePage.css';
import API from './config';
import { fetchAllPages, authJsonHeaders } from './utils/apiFetchAll';
import { useSharedData } from './DataContext';
import { useMobileExperience } from './utils/mobileApp';



const ProfilePage = ({ user, submissions = [], onLogout }) => {
  const isMobile = useMobileExperience();
  const { faculty: contextFaculty, setFaculty, courses: contextCourses, selectedSemester, selectedAcademicYear } = useSharedData();
  const userId = user?.id || user?.empId || '';

  const [myWorkloads, setMyWorkloads] = useState([]);
  const [facultyList, setFacultyList] = useState([]);
  const [courseList, setCourseList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  // Sync shared context data to local state
  useEffect(() => {
    if (contextFaculty) {
      setFacultyList(contextFaculty);
    }
    if (contextCourses) {
      setCourseList(contextCourses);
    }
  }, [contextFaculty, contextCourses]);



  // Edit profile state
  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState({ mobile: '', email: '' });
  const [editSaving, setEditSaving] = useState(false);
  const [editMsg, setEditMsg] = useState({ text: '', ok: false });
  const [emailChangeStep, setEmailChangeStep] = useState('idle'); // 'idle' | 'otp_sent'
  const [emailReauthPassword, setEmailReauthPassword] = useState('');
  const [emailVerifyOtp, setEmailVerifyOtp] = useState('');

  // ── Change Password State ──
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [changeLoading, setChangeLoading] = useState(false);
  const [changeError, setChangeError] = useState('');
  const [changeSuccessModal, setChangeSuccessModal] = useState(null); // { account, changedAt, savedPassword }
  const [copiedSuccessPassword, setCopiedSuccessPassword] = useState(false);
  const [showModalPassword, setShowModalPassword] = useState(true);

  // Password strength calculation
  const newPassStrength = useMemo(() => {
    if (!newPassword) return { score: 0, label: '', color: '#94a3b8', width: '0%' };
    let score = 0;
    if (newPassword.length >= 8) score += 1;
    if (newPassword.length >= 12) score += 1;
    if (/[0-9]/.test(newPassword)) score += 1;
    if (/[a-z]/.test(newPassword) && /[A-Z]/.test(newPassword)) score += 1;
    if (/[^a-zA-Z0-9]/.test(newPassword)) score += 1;

    if (score <= 2) return { score, label: 'Weak', color: '#ef4444', width: '33%' };
    if (score <= 3) return { score, label: 'Moderate', color: '#f59e0b', width: '66%' };
    return { score, label: 'Strong', color: '#10b981', width: '100%' };
  }, [newPassword]);

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setChangeError('');

    if (!currentPassword) {
      setChangeError('Please enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setChangeError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword === currentPassword) {
      setChangeError('New password must be different from your current password.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setChangeError('New password and confirm password do not match.');
      return;
    }

    setChangeLoading(true);
    try {
      const res = await fetch(`${API}/deva/auth/change-password`, {
        method: 'PUT',
        headers: {
          ...authHeaders(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmPassword,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        setChangeError(data.message || (data.errors && data.errors[0]?.message) || 'Failed to change password.');
      } else {
        if (data.data?.token) {
          localStorage.setItem('wlm_token', data.data.token);
        }
        if (data.data?.user) {
          localStorage.setItem('wlm_user', JSON.stringify(data.data.user));
        }

        // Show the confirmation & screenshot screen
        setChangeSuccessModal({
          account: data.data?.account || userId,
          changedAt: data.data?.changedAt || new Date().toISOString(),
          savedPassword: newPassword,
        });

        // Reset sensitive inputs
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } catch {
      setChangeError('Network error. Could not reach the authentication server.');
    } finally {
      setChangeLoading(false);
    }
  };

  const authHeaders = useCallback(() => ({ ...authJsonHeaders() }), []);

  const formatSyncedAt = useCallback((date) => {
    if (!date) return 'Not synced yet';
    return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }, []);

  const loadProfileData = useCallback(async ({ withLoader = true } = {}) => {
    if (!userId) {
      if (withLoader) setLoading(false);
      return;
    }
    if (withLoader) setLoading(true);
    setApiError('');
    
    // Clear old data immediately to prevent stale cross-semester leakage
    if (withLoader) setMyWorkloads([]);

    try {
      const headers = authHeaders();
      const workloadParams = { empId: String(userId), semester: selectedSemester, academicYear: selectedAcademicYear };
      const [wData] = await Promise.all([
        fetchAllPages('/deva/workloads', workloadParams, { headers }),
      ]);

      if (!wData.success) {
        setApiError(wData.message || 'Failed to load profile data.');
        return;
      }

      const allWorkloads = wData.data || [];
      setMyWorkloads(allWorkloads.filter((workload) => String(workload.empId) === String(userId)));
      setLastSyncedAt(new Date());
    } catch {
      setApiError('Failed to load profile data.');
    } finally {
      if (withLoader) setLoading(false);
    }
  }, [authHeaders, userId, selectedSemester, selectedAcademicYear]);

  // Refetch current user's faculty data from backend
  const refetchFacultyProfile = useCallback(async () => {
    if (!userId) return false;
    try {

      const headers = authHeaders();
      const response = await fetch(`${API}/deva/faculty/${userId}`, {
        method: 'GET',
        headers,
      });
      const data = await response.json();
      
      if (response.ok && data?.success && data?.data) {
        const updatedFaculty = data.data;

        
        // Update local faculty list
        setFacultyList(prev => prev.map(f => f.empId === userId ? updatedFaculty : f));
        
        // Update shared context
        setFaculty(prev => prev.map(f => f.empId === userId ? updatedFaculty : f));
        

        return true;
      } else {
        console.warn('[ProfilePage] Failed to refetch faculty profile:', data?.message);
        return false;
      }
    } catch (err) {
      console.error('[ProfilePage] Error refetching faculty profile:', err.message);
      return false;
    }
  }, [userId, authHeaders, setFaculty]);

  useEffect(() => {
    loadProfileData({ withLoader: true });
  }, [loadProfileData]);

  // Find this faculty member by their login employee ID
  const matchedFacultyProfile = (facultyList || []).find(f => f.empId === userId);
  let profile = matchedFacultyProfile;
  const hasFacultyRecord = Boolean(matchedFacultyProfile);
  
  if (!profile && (user?.role === 'admin' || user?.role === 'Admin' || user?.canAccessAdmin === true)) {
    profile = {
      empId: userId,
      name: user?.name || 'System Administrator',
      designation: 'Admin',
      mobile: 'N/A',
      email: 'N/A',
      capacity: 0,
      status: 'Green',
      allocatedHours: 0,
      remainingHours: 0,
      utilizationPercentage: 0
    };
  }

  // Their preference submission (if any)
  const mySubmission = (submissions || []).find(s =>
    s.empId === userId &&
    (!selectedSemester || !s.semester || s.semester === selectedSemester) &&
    (!selectedAcademicYear || !s.academicYear || s.academicYear === selectedAcademicYear)
  );

  // Initials for avatar
  const getInitials = (name = '') => {
    const words = name.replace(/^(Prof\.|Dr\.|Mr\.|Mrs\.|Ms\.)\s*/i, '').trim().split(/\s+/);
    return words.slice(0, 2).map(w => w[0]).join('').toUpperCase();
  };

  // Avatar background colour based on empId
  const AVATAR_COLORS = [
    ['#6366f1', '#a855f7'], ['#f97316', '#ef4444'], ['#06b6d4', '#3b82f6'],
    ['#22c55e', '#16a34a'], ['#facc15', '#f97316'], ['#ec4899', '#a855f7'],
  ];
  const avatarPair = AVATAR_COLORS[(parseInt(userId, 10) || 0) % AVATAR_COLORS.length];

  const getCourseById = (id) => (courseList || []).find(c => String(c.id ?? c.courseId ?? '') === String(id ?? ''));

  // Open edit mode with current values (only editable fields)
  const openEditMode = useCallback(() => {
    if (profile) {
      setEditForm({
        mobile: profile.mobile === 'N/A' ? '' : (profile.mobile || ''),
        email: profile.email === 'N/A' ? '' : (profile.email || ''),
      });
      setEditMsg({ text: '', ok: false });
      setEmailChangeStep('idle');
      setEmailReauthPassword('');
      setEmailVerifyOtp('');
      setEditMode(true);
    }
  }, [profile]);

  // Close edit mode
  const closeEditMode = () => {
    setEditMode(false);
    setEditForm({ mobile: '', email: '' });
    setEditMsg({ text: '', ok: false });
    setEmailChangeStep('idle');
    setEmailReauthPassword('');
    setEmailVerifyOtp('');
  };

  // Save profile changes (email changes for non-admins use password re-auth + OTP verification)
  const saveProfileChanges = async () => {
    if (!profile) return;

    const isAdminUser = user?.role === 'admin' || user?.role === 'Admin' || user?.canAccessAdmin === true;
    const origEmail = (profile.email === 'N/A' ? '' : (profile.email || '')).trim().toLowerCase();
    const nextEmail = String(editForm.email || '').trim().toLowerCase();
    const emailChanged = nextEmail !== origEmail;
    const origMobile = (profile.mobile === 'N/A' ? '' : (profile.mobile || '')).trim();
    const nextMobile = String(editForm.mobile || '').trim();
    const mobileChanged = nextMobile !== origMobile;

    setEditSaving(true);
    setEditMsg({ text: '', ok: false });

    try {
      // 1. Confirm pending email OTP if step 2 is active
      if (!isAdminUser && emailChanged && emailChangeStep === 'otp_sent') {
        const otpRes = await fetch(`${API}/deva/auth/confirm-email-change`, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ newEmail: nextEmail, otp: emailVerifyOtp.trim() }),
        });
        const otpData = await otpRes.json();
        if (!otpRes.ok || !otpData?.success) {
          setEditMsg({ text: otpData?.message || 'Invalid verification OTP.', ok: false });
          return;
        }
        if (otpData.data?.token) localStorage.setItem('wlm_token', otpData.data.token);
        if (otpData.data?.user) localStorage.setItem('wlm_user', JSON.stringify(otpData.data.user));
        if (mobileChanged) {
          const mobileRes = await fetch(`${API}/deva/faculty/${encodeURIComponent(userId)}`, {
            method: 'PUT',
            headers: authHeaders(),
            body: JSON.stringify({ mobile: nextMobile }),
          });
          const mobileData = await mobileRes.json().catch(() => ({}));
          if (!mobileRes.ok || !mobileData?.success) {
            await refetchFacultyProfile();
            setEditMsg({
              text: mobileData?.message || 'Email updated, but mobile update failed. Please check the mobile format.',
              ok: false,
            });
            return;
          }
        }
        const refetchSuccess = await refetchFacultyProfile();
        setEditMsg({
          text: refetchSuccess ? 'Email verified and profile updated!' : 'Email updated. Please refresh if needed.',
          ok: true,
        });
        setTimeout(() => closeEditMode(), 1500);
        return;
      }

      // 2. Request OTP when non-admin alters email address
      if (!isAdminUser && emailChanged) {
        if (!emailReauthPassword) {
          setEditMsg({ text: 'Enter your current password to verify your email change.', ok: false });
          return;
        }
        const reqRes = await fetch(`${API}/deva/auth/request-email-change`, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ currentPassword: emailReauthPassword, newEmail: nextEmail }),
        });
        const reqData = await reqRes.json();
        if (!reqRes.ok || !reqData?.success) {
          setEditMsg({ text: reqData?.message || 'Could not send email verification code.', ok: false });
          return;
        }
        setEmailChangeStep('otp_sent');
        setEditMsg({ text: reqData?.message || 'Verification OTP sent to your new email.', ok: true });
        return;
      }

      const payload = { mobile: nextMobile };
      if (isAdminUser) payload.email = String(editForm.email).trim();

      const response = await fetch(`${API}/deva/faculty/${userId}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok || !data?.success) {
        let errorMsg = data?.message || 'Failed to update profile';
        if (data?.errors && Array.isArray(data.errors)) {
          const errorDetails = data.errors.map(e => `${e.field}: ${e.message}`).join('; ');
          errorMsg = `Validation error: ${errorDetails}`;
        }
        setEditMsg({ text: errorMsg, ok: false });
        return;
      }

      const refetchSuccess = await refetchFacultyProfile();
      
      if (refetchSuccess) {
        setEditMsg({ text: 'Profile updated successfully!', ok: true });
        
        setTimeout(() => {
          closeEditMode();
        }, 1500);
      } else {
        setEditMsg({ text: 'Profile saved but unable to refresh. Please reload the page.', ok: false });
      }
    } catch (error) {
      console.error('Error updating profile:', error);
      setEditMsg({ text: 'Error updating profile: ' + (error.message || 'Unknown error'), ok: false });
    } finally {
      setEditSaving(false);
    }
  };

  if (!profile) {
    return (
      <main className="pp-wrapper">
        {apiError && (
          <div className="pp-error-banner">
            <span>⚠️ {apiError}</span>
            <button className="pp-error-retry" onClick={() => loadProfileData({ withLoader: true })}>Retry</button>
          </div>
        )}
        <div className="pp-not-found">
          <div className="pp-nf-icon">🔍</div>
          <h2>Profile Not Found</h2>
          <p>Employee ID <strong>{userId || '—'}</strong> is not registered in the faculty directory.</p>
          <p className="pp-nf-sub">Contact your administrator to link your account.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="pp-wrapper">
      {apiError && (
        <div className="pp-error-banner">
          <span>⚠️ {apiError}</span>
          <button className="pp-error-retry" onClick={() => loadProfileData({ withLoader: true })}>Retry</button>
        </div>
      )}

      <div className="pp-sync-meta-row">
        <span className="pp-sync-meta">Last synced: {formatSyncedAt(lastSyncedAt)}</span>
        <button className="pp-sync-btn" onClick={() => loadProfileData({ withLoader: true })} disabled={loading}>
          {loading ? 'Syncing…' : '↻ Retry Sync'}
        </button>
      </div>

      {/* ── Hero Card ──────────────────────────────────── */}
      <div className="pp-hero">
        <div
          className="pp-avatar"
          style={{
            background: `linear-gradient(135deg, ${avatarPair[0]}, ${avatarPair[1]})`,
            boxShadow: `0 0 28px ${avatarPair[0]}88`,
          }}
        >
          {getInitials(profile.name)}
        </div>

        <div className="pp-hero-info">
          <h1 className="pp-name">{profile.name}</h1>
          <span className="pp-designation-badge">{profile.designation}</span>
          <div className="pp-emp-id-tag">
            <span className="pp-emp-label">Employee&nbsp;ID</span>
            <span className="pp-emp-val">{profile.empId}</span>
          </div>
        </div>

        <div className="pp-hero-stats">
          <div className="pp-hstat">
            <span className="pp-hstat-val">{mySubmission ? (mySubmission.prefs ?? mySubmission.preferences ?? []).filter(Boolean).length : 0}</span>
            <span className="pp-hstat-label">Preferences</span>
          </div>
          <div className="pp-hstat">
            <span className="pp-hstat-val">{myWorkloads.length}</span>
            <span className="pp-hstat-label">Assignments</span>
          </div>
        </div>
      </div>

      <div className="pp-body">

        {/* ── Contact Details ─────────────────────────── */}
        <section className="pp-section">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
            <h2 className="pp-sec-title" style={{ margin: 0 }}>
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                <circle cx="12" cy="7" r="4"/>
              </svg>
              Personal Details
            </h2>
            {hasFacultyRecord && (
              <button 
                className="pp-edit-btn"
                onClick={openEditMode}
                title="Edit your profile details"
              >
                ✎ Edit Profile
              </button>
            )}
            {profile.empId && userId && profile.empId !== userId && (
              <span style={{ fontSize: '12px', color: '#999', marginLeft: '8px' }}>
                (View only - can only edit your own profile)
              </span>
            )}
          </div>
          <div className="pp-detail-grid">
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Full Name</span>
              <span className="pp-dc-val">{profile.name}</span>
            </div>
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Employee ID</span>
              <span className="pp-dc-val pp-mono">{profile.empId}</span>
            </div>
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Designation</span>
              <span className="pp-dc-val">{profile.designation}</span>
            </div>
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Mobile</span>
              <span className="pp-dc-val pp-mono">
                {profile.mobile || <span className="pp-na">—</span>}
              </span>
            </div>
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Email</span>
              <span className="pp-dc-val pp-mono">
                {profile.email
                  ? <a href={`mailto:${profile.email}`} className="pp-email-link">{profile.email}</a>
                  : <span className="pp-na">—</span>}
              </span>
            </div>
          </div>
        </section>

        {/* ── Work Capacity ─────────────────────── */}
        <section className="pp-section">
          <h2 className="pp-sec-title">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
              <line x1="3" y1="9" x2="21" y2="9"/>
              <line x1="9" y1="21" x2="9" y2="9"/>
            </svg>
            Work Capacity
            {profile.status === 'Overloaded' && <span className="pp-badge" style={{ background: '#ef4444' }}>Overloaded</span>}
            {profile.status === 'Full' && <span className="pp-badge" style={{ background: '#f97316' }}>Full</span>}
            {profile.status === 'Nearly Full' && <span className="pp-badge" style={{ background: '#eab308' }}>Nearly Full</span>}
            {(profile.status === 'Available' || profile.status === 'Green') && <span className="pp-badge" style={{ background: '#22c55e' }}>Available</span>}
          </h2>
          
          <div className="pp-detail-grid">
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Weekly Capacity Hours</span>
              <span className="pp-dc-val pp-mono">{profile.capacity}</span>
            </div>

            <div className="pp-detail-cell">
              <span className="pp-dc-label">Current Allocated Hours</span>
              <span className="pp-dc-val pp-mono">{profile.allocated ?? profile.allocatedHours ?? 0}</span>
            </div>
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Remaining Hours</span>
              <span className="pp-dc-val pp-mono">{profile.remaining ?? profile.remainingHours ?? Math.max(0, Number(profile.capacity || 0) - Number(profile.allocated || 0))}</span>
            </div>
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Utilization Percentage</span>
              <span className="pp-dc-val pp-mono">{profile.workloadPercentage ?? profile.utilizationPercentage ?? 0}%</span>
            </div>
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Last Updated</span>
              <span className="pp-dc-val">{profile.updatedAt ? new Date(profile.updatedAt).toLocaleString() : 'N/A'}</span>
            </div>
            <div className="pp-detail-cell">
              <span className="pp-dc-label">Updated By</span>
              <span className="pp-dc-val">{profile.updatedBy || 'System'}</span>
            </div>
          </div>
          {(() => {
            const pct = Number(profile.workloadPercentage ?? profile.utilizationPercentage ?? 0);
            const barColor =
              profile.status === 'Overloaded' || profile.status === 'Full' || profile.status === 'Red'
                ? '#ef4444'
                : (profile.status === 'Nearly Full' || profile.status === 'Yellow')
                  ? '#eab308'
                  : '#22c55e';
            return (
              <div style={{ marginTop: '16px', background: '#f1f5f9', borderRadius: '4px', height: '12px', overflow: 'hidden' }}>
                <div style={{
                  width: `${Math.min(pct, 100)}%`,
                  background: barColor,
                  height: '100%',
                  transition: 'width 0.3s ease, background 0.3s ease'
                }} />
              </div>
            );
          })()}
        </section>

        {/* ── Course Preferences ─────────────────────── */}
        <section className="pp-section">
          <h2 className="pp-sec-title">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
              <line x1="16" y1="13" x2="8" y2="13"/>
              <line x1="16" y1="17" x2="8" y2="17"/>
            </svg>
            Course Preferences
            {mySubmission
              ? <span className="pp-badge pp-badge-green">Submitted</span>
              : <span className="pp-badge pp-badge-gray">Not Submitted</span>}
          </h2>

          {mySubmission ? (
            <>
              <p className="pp-sub-meta">
                Submitted on <strong>{new Date(mySubmission.submittedAt).toLocaleString()}</strong>
              </p>
              <div className="pp-pref-list">
                {(mySubmission.prefs ?? mySubmission.preferences ?? []).map((pid, idx) => {
                  const c = getCourseById(pid);
                  if (!c) return null;
                  return (
                    <div className="pp-pref-card" key={pid}>
                      <div className="pp-pref-rank">P{idx + 1}</div>
                      <div className="pp-pref-info">
                        <span className="pp-pref-code">{c.subjectCode}</span>
                        <span className="pp-pref-name">{c.subjectName}</span>
                        <span className="pp-pref-prog">{c.program} · {c.courseType}</span>
                      </div>
                      <div className="pp-pref-ltpc">
                        <span style={{ '--ltpc-c': '#818cf8' }}>L{c.L}</span>
                        <span style={{ '--ltpc-c': '#fb923c' }}>T{c.T}</span>
                        <span style={{ '--ltpc-c': '#34d399' }}>P{c.P}</span>
                        <span style={{ '--ltpc-c': '#f472b6' }}>C{c.C}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="pp-empty">
              <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="8" x2="12" y2="12"/>
                <line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
              <p>No course preferences submitted yet.</p>
            </div>
          )}
        </section>

        {/* ── Workload Assignments ────────────────────── */}
        <section className="pp-section">
          <h2 className="pp-sec-title">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
              <line x1="8" y1="21" x2="16" y2="21"/>
              <line x1="12" y1="17" x2="12" y2="21"/>
            </svg>
            Assigned Workloads
            <span className="pp-badge" style={{ background: '#f97316' }}>{myWorkloads.length}</span>
          </h2>

          {myWorkloads.length > 0 ? (
            isMobile ? (
              <div className="nm-card-list">
                {myWorkloads.map((w) => (
                  <div key={w.id} className="nm-card">
                    <div className="nm-card-head">
                      <div className="nm-card-title-wrap">
                        <div className="nm-card-sub" style={{ marginBottom: '4px' }}>
                          <span className="nm-badge nm-badge-indigo">{w.subjectCode}</span>
                          <span className="nm-badge nm-badge-slate">Yr {w.year}</span>
                          <span className="nm-badge nm-badge-amber">Sec {w.section}</span>
                        </div>
                        <h4 className="nm-card-title">{w.subjectName}</h4>
                      </div>
                    </div>
                    <div className="nm-metrics-grid">
                      <div className="nm-metric-tile">
                        <span className="nm-metric-label">L</span>
                        <span className="nm-metric-val">{w.manualL}</span>
                      </div>
                      <div className="nm-metric-tile">
                        <span className="nm-metric-label">T</span>
                        <span className="nm-metric-val">{w.manualT}</span>
                      </div>
                      <div className="nm-metric-tile">
                        <span className="nm-metric-label">P</span>
                        <span className="nm-metric-val">{w.manualP}</span>
                      </div>
                      <div className="nm-metric-tile">
                        <span className="nm-metric-label">C</span>
                        <span className="nm-metric-val">{w.C}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
            <div className="pp-wl-table-wrap">
              <table className="pp-wl-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Subject Code</th>
                    <th>Subject Name</th>
                    <th>Year</th>
                    <th>Sec</th>
                    <th>L</th>
                    <th>T</th>
                    <th>P</th>
                    <th>C</th>
                  </tr>
                </thead>
                <tbody>
                  {myWorkloads.map((w, i) => (
                    <tr key={w.id}>
                      <td>{i + 1}</td>
                      <td className="pp-mono">{w.subjectCode}</td>
                      <td>{w.subjectName}</td>
                      <td><span className="pp-year-pill">{w.year}</span></td>
                      <td><span className="pp-sec-pill">{w.section}</span></td>
                      <td className="pp-td-l">{w.manualL}</td>
                      <td className="pp-td-t">{w.manualT}</td>
                      <td className="pp-td-p">{w.manualP}</td>
                      <td className="pp-td-c">{w.C}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )
          ) : (
            <div className="pp-empty">
              <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="7" width="20" height="14" rx="2" ry="2"/>
                <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>
              </svg>
              <p>No workload assignments yet.</p>
            </div>
          )}
        </section>



        {/* ── Change Password Section ─────────────────── */}
        <section className="pp-section">
          <h2 className="pp-sec-title">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
            </svg>
            Change Password
          </h2>
          <p style={{ marginBottom: '20px', fontSize: '13.5px', color: '#64748b', lineHeight: 1.5 }}>
            Update your account password securely.
            <span style={{ display: 'block', marginTop: '4px', color: '#4f46e5', fontWeight: 500 }}>
              💡 If you have not set a personal password yet, your current password is your registered mobile number.
            </span>
          </p>

          <form onSubmit={handleChangePassword} style={{ maxWidth: 520 }}>
            {changeError && (
              <div style={{
                marginBottom: '16px',
                padding: '10px 14px',
                borderRadius: '8px',
                background: '#fee2e2',
                color: '#991b1b',
                fontSize: '13px',
                fontWeight: 500,
                border: '1px solid #fecaca',
              }}>
                ⚠️ {changeError}
              </div>
            )}

            {/* Current Password */}
            <div className="pp-form-group" style={{ marginBottom: '16px' }}>
              <label className="pp-dc-label" style={{ fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                Current Password <span style={{ color: '#ef4444' }}>*</span>
              </label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  type={showCurrent ? 'text' : 'password'}
                  className="pp-input"
                  style={{ width: '100%', paddingRight: '40px', background: '#fff', borderColor: '#cbd5e1' }}
                  placeholder="Enter current password or mobile number"
                  value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent(s => !s)}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    color: '#64748b',
                    padding: '4px',
                  }}
                  tabIndex={-1}
                  aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                >
                  {showCurrent ? '👁️' : '🔒'}
                </button>
              </div>
            </div>

            {/* New Password */}
            <div className="pp-form-group" style={{ marginBottom: '16px' }}>
              <label className="pp-dc-label" style={{ fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                New Password <span style={{ color: '#ef4444' }}>*</span>
              </label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  type={showNew ? 'text' : 'password'}
                  className="pp-input"
                  style={{ width: '100%', paddingRight: '40px', background: '#fff', borderColor: '#cbd5e1' }}
                  placeholder="Enter new password (minimum 8 characters)"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowNew(s => !s)}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    color: '#64748b',
                    padding: '4px',
                  }}
                  tabIndex={-1}
                  aria-label={showNew ? 'Hide new password' : 'Show new password'}
                >
                  {showNew ? '👁️' : '🔒'}
                </button>
              </div>

              {/* Password strength indicator */}
              {newPassword && (
                <div style={{ marginTop: '8px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '4px' }}>
                    <span style={{ color: '#64748b' }}>Strength:</span>
                    <strong style={{ color: newPassStrength.color }}>{newPassStrength.label}</strong>
                  </div>
                  <div style={{ width: '100%', height: '5px', background: '#e2e8f0', borderRadius: '4px', overflow: 'hidden' }}>
                    <div style={{ width: newPassStrength.width, height: '100%', background: newPassStrength.color, transition: 'all 0.3s' }} />
                  </div>
                  <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: '11.5px', color: '#64748b', lineHeight: 1.5 }}>
                    <li style={{ color: newPassword.length >= 8 ? '#10b981' : '#64748b' }}>At least 8 characters</li>
                    <li style={{ color: (/[0-9]/.test(newPassword) && /[a-zA-Z]/.test(newPassword)) ? '#10b981' : '#64748b' }}>Letters and numbers</li>
                  </ul>
                </div>
              )}
            </div>

            {/* Confirm New Password */}
            <div className="pp-form-group" style={{ marginBottom: '20px' }}>
              <label className="pp-dc-label" style={{ fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                Confirm New Password <span style={{ color: '#ef4444' }}>*</span>
              </label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  type={showConfirm ? 'text' : 'password'}
                  className="pp-input"
                  style={{ width: '100%', paddingRight: '40px', background: '#fff', borderColor: '#cbd5e1' }}
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm(s => !s)}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    background: 'transparent',
                    border: 'none',
                    cursor: 'pointer',
                    color: '#64748b',
                    padding: '4px',
                  }}
                  tabIndex={-1}
                  aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                >
                  {showConfirm ? '👁️' : '🔒'}
                </button>
              </div>

              {confirmPassword && (
                <div style={{ marginTop: '6px', fontSize: '12px' }}>
                  {newPassword === confirmPassword ? (
                    <span style={{ color: '#10b981', fontWeight: 600 }}>✓ Passwords match</span>
                  ) : (
                    <span style={{ color: '#ef4444', fontWeight: 600 }}>✕ Passwords do not match</span>
                  )}
                </div>
              )}
            </div>

            <button
              type="submit"
              className="pp-btn-save"
              disabled={changeLoading || !currentPassword || !newPassword || !confirmPassword}
              style={{
                background: '#4f46e5',
                color: '#fff',
                padding: '10px 24px',
                borderRadius: '8px',
                border: 'none',
                fontWeight: 600,
                fontSize: '14px',
                cursor: changeLoading ? 'default' : 'pointer',
                opacity: (changeLoading || !currentPassword || !newPassword || !confirmPassword) ? 0.7 : 1,
              }}
            >
              {changeLoading ? 'Updating Password…' : 'Change Password'}
            </button>
          </form>
        </section>

        {/* ── Logout ──────────────────────────────────── */}
        <section className="pp-section">
          <h2 className="pp-sec-title">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
              <polyline points="16 17 21 12 16 7"/>
              <line x1="21" y1="12" x2="9" y2="12"/>
            </svg>
            Session Management
          </h2>
          <p style={{ marginBottom: '16px', fontSize: '14px', color: '#666' }}>
            Logging out will end your current session. You'll need to log in again to access your account.
            Remember: Only one active login session is allowed per user account.
          </p>
          <button
            className="cp-btn"
            style={{ 
              marginTop: 12,
              background: '#dc2626',
              color: '#fff',
              border: 'none',
              padding: '10px 20px',
              borderRadius: '6px',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: 500,
              transition: 'background 0.2s'
            }}
            onMouseOver={(e) => e.target.style.background = '#b91c1c'}
            onMouseOut={(e) => e.target.style.background = '#dc2626'}
            onClick={async () => {
              try {

                // Call logout endpoint to clear session
                await fetch(`${API}/deva/auth/logout`, {
                  method: 'POST',
                  headers: authHeaders(),
                });
              } catch (err) {
                console.error('Logout error:', err);
              } finally {
                // Clear local storage and redirect to login
                if (onLogout) {
                  onLogout();
                }
              }
            }}
          >
            Logout
          </button>
        </section>

        {/* Legal & Policies Card */}
        <section className="pp-card" style={{ borderLeft: '4px solid #6366f1' }}>
          <h2 className="pp-card-title">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            </svg>
            Legal &amp; Policies
          </h2>
          <p style={{ marginBottom: '14px', fontSize: '13.5px', color: '#64748b' }}>
            Review how CSE Faculty Work collects, uses, and safeguards institutional faculty &amp; workload information.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            <Link
              to="/privacy-policy"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '9px 15px',
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #eef2ff 0%, #e0e7ff 100%)',
                color: '#4338ca',
                border: '1px solid #c7d2fe',
                textDecoration: 'none',
                fontSize: '13px',
                fontWeight: 600,
              }}
            >
              Privacy Policy →
            </Link>
            <Link
              to="/terms"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '9px 15px',
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)',
                color: '#334155',
                border: '1px solid #cbd5e1',
                textDecoration: 'none',
                fontSize: '13px',
                fontWeight: 600,
              }}
            >
              Terms &amp; Conditions →
            </Link>
          </div>
        </section>

      </div>

      {/* ── Edit Profile Modal ──────────────────────── */}
      {editMode && (
        <div className="pp-modal-overlay" onClick={closeEditMode}>
          <div className="pp-modal" onClick={e => e.stopPropagation()}>
            <div className="pp-modal-header">
              <h3>Edit Profile</h3>
              <button className="pp-modal-close" onClick={closeEditMode}>✕</button>
            </div>

            <div className="pp-modal-body">
              <div style={{
                marginBottom: '16px',
                padding: '12px 14px',
                borderRadius: '6px',
                background: '#eff6ff',
                color: '#1e40af',
                fontSize: '13px',
                borderLeft: '4px solid #3b82f6',
              }}>
                ℹ️ <strong>Editable fields:</strong> Email and Mobile Number only<br/>
                Name and Designation are fixed in the system and cannot be changed.
              </div>

              {editMsg.text && (
                <div style={{
                  marginBottom: '12px',
                  padding: '10px 12px',
                  borderRadius: '6px',
                  background: editMsg.ok ? '#dcfce7' : '#fee2e2',
                  color: editMsg.ok ? '#166534' : '#991b1b',
                  fontSize: '13px',
                  fontWeight: 500,
                }}>
                  {editMsg.text}
                </div>
              )}

              <div className="pp-edit-form">
                <div className="pp-form-group" style={{ borderBottom: '1px solid #e5e7eb', paddingBottom: '12px', marginBottom: '12px' }}>
                  <label className="pp-dc-label" style={{ color: '#666', fontSize: '13px' }}>Full Name (Read-only)</label>
                  <div className="pp-input" style={{ background: '#f3f4f6', color: '#6b7280', cursor: 'not-allowed' }}>
                    {profile.name}
                  </div>
                </div>

                <div className="pp-form-group" style={{ borderBottom: '1px solid #e5e7eb', paddingBottom: '12px', marginBottom: '12px' }}>
                  <label className="pp-dc-label" style={{ color: '#666', fontSize: '13px' }}>Designation (Read-only)</label>
                  <div className="pp-input" style={{ background: '#f3f4f6', color: '#6b7280', cursor: 'not-allowed' }}>
                    {profile.designation}
                  </div>
                </div>

                <div className="pp-form-group">
                  <label className="pp-dc-label">Mobile Number</label>
                  <input
                    type="tel"
                    className="pp-input"
                    value={editForm.mobile}
                    onChange={e => setEditForm(f => ({ ...f, mobile: e.target.value }))}
                    placeholder="Enter your mobile number"
                    maxLength="15"
                  />
                </div>

                <div className="pp-form-group">
                  <label className="pp-dc-label">Email Address</label>
                  <input
                    type="email"
                    className="pp-input"
                    value={editForm.email}
                    onChange={e => {
                      setEditForm(f => ({ ...f, email: e.target.value }));
                      setEmailChangeStep('idle');
                    }}
                    placeholder="Enter your email address"
                  />
                  <span style={{ fontSize: '12px', color: '#64748b', marginTop: '4px', display: 'block' }}>
                    Changing your email requires password verification and a 6-digit OTP sent to the new address.
                  </span>
                </div>

                {!(user?.role === 'admin' || user?.role === 'Admin' || user?.canAccessAdmin === true) &&
                  String(editForm.email || '').trim().toLowerCase() !== String((profile.email === 'N/A' ? '' : profile.email) || '').trim().toLowerCase() && (
                  <>
                    <div className="pp-form-group">
                      <label className="pp-dc-label">Current Password (Required to Change Email)</label>
                      <input
                        type="password"
                        className="pp-input"
                        value={emailReauthPassword}
                        onChange={e => setEmailReauthPassword(e.target.value)}
                        placeholder="Enter your current account password"
                        autoComplete="current-password"
                      />
                    </div>
                    {emailChangeStep === 'otp_sent' && (
                      <div className="pp-form-group">
                        <label className="pp-dc-label">6-Digit Email Verification OTP</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          className="pp-input"
                          value={emailVerifyOtp}
                          onChange={e => setEmailVerifyOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="Enter 6-digit OTP sent to new email"
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="pp-modal-footer">
              <button
                className="pp-btn-cancel"
                onClick={closeEditMode}
                disabled={editSaving}
              >
                Cancel
              </button>
              <button
                className="pp-btn-save"
                onClick={saveProfileChanges}
                disabled={editSaving}
              >
                {editSaving
                  ? 'Processing…'
                  : (emailChangeStep === 'otp_sent'
                      ? 'Verify OTP & Save'
                      : (!(user?.role === 'admin' || user?.role === 'Admin' || user?.canAccessAdmin === true) &&
                          String(editForm.email || '').trim().toLowerCase() !== String((profile.email === 'N/A' ? '' : profile.email) || '').trim().toLowerCase()
                          ? 'Send Verification OTP'
                          : 'Save Changes'))}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Password Change Screenshot & Confirmation Modal ── */}
      {changeSuccessModal && (
        <div className="pp-modal-overlay">
          <div className="pp-modal" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <div className="pp-modal-header" style={{ borderBottom: '1px solid #e2e8f0', background: 'linear-gradient(135deg, #1e3a8a 0%, #3b82f6 100%)', color: '#fff', borderRadius: '14px 14px 0 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '20px' }}>🔐</span>
                <h3 style={{ margin: 0, color: '#ffffff', fontSize: '18px' }}>Password Changed Successfully</h3>
              </div>
            </div>

            <div className="pp-modal-body" style={{ padding: '22px 24px' }}>
              <div style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '8px',
                padding: '12px 16px',
                marginBottom: '16px',
                fontSize: '13.5px',
                color: '#334155',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px 10px', marginBottom: '6px' }}>
                  <span style={{ color: '#64748b', fontWeight: 600 }}>Account Identifier:</span>
                  <strong style={{ color: '#0f172a', wordBreak: 'break-word' }}>{changeSuccessModal.account}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px 10px' }}>
                  <span style={{ color: '#64748b', fontWeight: 600 }}>Changed At:</span>
                  <span style={{ color: '#0f172a' }}>{new Date(changeSuccessModal.changedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</span>
                </div>
              </div>

              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '6px' }}>
                  Your New Password:
                </label>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  background: '#f1f5f9',
                  border: '2px solid #cbd5e1',
                  borderRadius: '8px',
                  padding: '6px 10px',
                  gap: '8px',
                }}>
                  <input
                    type={showModalPassword ? 'text' : 'password'}
                    readOnly
                    value={changeSuccessModal.savedPassword}
                    style={{
                      flex: '1 1 140px',
                      minWidth: 0,
                      border: 'none',
                      background: 'transparent',
                      fontFamily: 'monospace',
                      fontSize: '16px',
                      fontWeight: 700,
                      color: '#0f172a',
                      outline: 'none',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowModalPassword(s => !s)}
                    style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#64748b', padding: '6px 8px', minWidth: '34px', minHeight: '34px', fontSize: '16px' }}
                    title={showModalPassword ? 'Hide password' : 'Show password'}
                  >
                    {showModalPassword ? '👁️' : '🔒'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(changeSuccessModal.savedPassword);
                      setCopiedSuccessPassword(true);
                      setTimeout(() => setCopiedSuccessPassword(false), 2000);
                    }}
                    style={{
                      background: copiedSuccessPassword ? '#10b981' : '#2563eb',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '6px',
                      padding: '8px 14px',
                      minHeight: '34px',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'background 0.2s',
                    }}
                  >
                    {copiedSuccessPassword ? '✓ Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              <div style={{
                background: '#fffbeb',
                borderLeft: '4px solid #f59e0b',
                padding: '12px 14px',
                borderRadius: '6px',
                color: '#92400e',
                fontSize: '13px',
                lineHeight: 1.5,
                marginBottom: '16px',
              }}>
                <strong>Important:</strong> Please take a screenshot of your new password for future logins and store it securely, or save it in your password manager.
              </div>

              <p style={{ fontSize: '12.5px', color: '#64748b', margin: 0, lineHeight: 1.5 }}>
                ✉️ A confirmation email has been sent to your registered email address linked with Department of CSE, VFSTR.
              </p>
            </div>

            <div className="pp-modal-footer" style={{ borderTop: '1px solid #e2e8f0', padding: '14px 24px' }}>
              <button
                type="button"
                className="pp-btn-save"
                onClick={() => {
                  setChangeSuccessModal(null);
                  setCopiedSuccessPassword(false);
                }}
                style={{ width: '100%', padding: '10px 16px', fontSize: '14px', fontWeight: 600, background: '#1e3a8a' }}
              >
                I Have Saved / Screenshotted My Password
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};

export default ProfilePage;

