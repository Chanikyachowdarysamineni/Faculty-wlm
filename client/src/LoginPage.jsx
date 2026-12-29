import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import API from './config';
import { useMobileExperience } from './utils/mobileApp';
import './LoginPage.css';

const OTP_LENGTH = 6;

const EyeIcon = ({ open }) =>
  open ? (
    <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
      <line x1="1" y1="1" x2="23" y2="23"/>
    </svg>
  ) : (
    <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
      <circle cx="12" cy="12" r="3"/>
    </svg>
  );

const UserFieldIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
    <circle cx="12" cy="7" r="4"/>
  </svg>
);

const LockFieldIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
    <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
  </svg>
);

const LoginPage = ({ onLogin }) => {
  const isMobile = useMobileExperience();
  // ── Mode: 'password' | 'otp'
  const [authMode, setAuthMode] = useState('password');
  const [capsLockOn, setCapsLockOn] = useState(false);

  // Common identifier
  const [employeeId, setEmployeeId] = useState('');

  // ── Password Login State
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  // ── Force Password Change Modal State (First Login)
  const [showForceChange, setShowForceChange] = useState(false);
  const [tempAuthData, setTempAuthData] = useState(null);
  const [forceNewPassword, setForceNewPassword] = useState('');
  const [forceConfirmPassword, setForceConfirmPassword] = useState('');
  const [forceError, setForceError] = useState('');
  const [forceLoading, setForceLoading] = useState(false);

  // ── OTP State: 'id' → 'otp'
  const [step, setStep] = useState('id');
  const [sendLoading, setSendLoading] = useState(false);
  const [sendError, setSendError] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');

  const [otpDigits, setOtpDigits] = useState(Array(OTP_LENGTH).fill(''));
  const [verifyStatus, setVerifyStatus] = useState('idle'); // 'idle' | 'verifying' | 'success' | 'error'
  const [verifyError, setVerifyError] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0); // seconds
  const otpRefs = useRef([]);
  const cooldownTimer = useRef(null);

  // ── Forgot Password State: 'request' | 'reset' | 'success'
  const [forgotStep, setForgotStep] = useState('request');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [forgotSuccessMsg, setForgotSuccessMsg] = useState('');
  const [forgotMaskedEmail, setForgotMaskedEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newResetPassword, setNewResetPassword] = useState('');
  const [confirmResetPassword, setConfirmResetPassword] = useState('');
  const [showNewResetPassword, setShowNewResetPassword] = useState(false);
  const [showConfirmResetPassword, setShowConfirmResetPassword] = useState(false);
  const [resetSuccessInfo, setResetSuccessInfo] = useState(null); // { account, changedAt, savedPassword }
  const [copiedResetPassword, setCopiedResetPassword] = useState(false);
  const [showSuccessResetPassword, setShowSuccessResetPassword] = useState(true);
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const forgotTimer = useRef(null);

  // Check URL query parameters for reset token on mount (direct email link)
  useEffect(() => {
    try {
      const search = window.location.search;
      if (search) {
        const params = new URLSearchParams(search);
        const tok = params.get('token');
        const emp = params.get('empId');
        if (tok) {
          setAuthMode('forgot');
          setForgotStep('reset');
          setResetToken(tok);
          if (emp) setEmployeeId(emp);
        }
      }
    } catch {}
  }, []);

  // Countdown timer for forgot password resend cooldown
  useEffect(() => {
    if (forgotCooldown <= 0) return;
    forgotTimer.current = setTimeout(() => setForgotCooldown(c => c - 1), 1000);
    return () => clearTimeout(forgotTimer.current);
  }, [forgotCooldown]);

  // Password strength calculation for new reset password
  const resetPassStrength = useMemo(() => {
    if (!newResetPassword) return { score: 0, label: '', color: '#94a3b8', width: '0%' };
    let score = 0;
    if (newResetPassword.length >= 8) score += 1;
    if (newResetPassword.length >= 12) score += 1;
    if (/[0-9]/.test(newResetPassword)) score += 1;
    if (/[a-z]/.test(newResetPassword) && /[A-Z]/.test(newResetPassword)) score += 1;
    if (/[^a-zA-Z0-9]/.test(newResetPassword)) score += 1;

    if (score <= 2) return { score, label: 'Weak', color: '#ef4444', width: '33%' };
    if (score <= 3) return { score, label: 'Moderate', color: '#f59e0b', width: '66%' };
    return { score, label: 'Strong', color: '#10b981', width: '100%' };
  }, [newResetPassword]);

  const parseApiResponse = async (res) => {
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        return await res.json();
      } catch {
        return { success: false, message: 'Invalid JSON response from server.' };
      }
    }
    const text = await res.text();
    console.error('Non-JSON response from server:', text);
    return {
      success: false,
      message: `Server returned HTTP ${res.status}. Please ensure backend is running.`,
    };
  };

  // ── Forgot Password: Step 1 (Request Reset Code / Link) ──
  const handleRequestReset = async (e) => {
    e.preventDefault();
    if (forgotLoading) return;
    setForgotError('');
    setForgotSuccessMsg('');

    const trimmedId = employeeId.trim();
    if (!trimmedId) {
      setForgotError('Please enter your Employee ID.');
      return;
    }

    setForgotLoading(true);
    setResetToken('');
    try {
      const res = await fetch(`${API}/deva/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: trimmedId }),
      });
      const data = await parseApiResponse(res);

      if (!res.ok || !data.success) {
        setForgotError(data.message || 'Failed to send password reset code. Please try again.');
      } else {
        setForgotMaskedEmail(data.data?.maskedEmail || 'your registered email');
        setForgotSuccessMsg(data.message || 'Password reset code sent to your registered email.');
        setForgotCooldown(60);
        setForgotStep('reset');
      }
    } catch {
      setForgotError('Could not reach server. Please check your connection.');
    } finally {
      setForgotLoading(false);
    }
  };

  // ── Forgot Password: Step 2 (Submit New Password + 6-digit Code or Token) ──
  const handleConfirmReset = async (e) => {
    e.preventDefault();
    if (forgotLoading) return;
    setForgotError('');

    if (!resetToken && (!resetCode || resetCode.trim().length < 6)) {
      setForgotError('Please enter the 6-digit verification code sent to your email.');
      return;
    }
    if (newResetPassword.length < 8) {
      setForgotError('New password must be at least 8 characters long.');
      return;
    }
    if (newResetPassword !== confirmResetPassword) {
      setForgotError('New password and confirm password do not match.');
      return;
    }

    setForgotLoading(true);
    setResetToken('');
    try {
      const payload = {
        employeeId: employeeId.trim(),
        newPassword: newResetPassword,
        confirmPassword: confirmResetPassword,
      };
      if (resetToken) {
        payload.token = resetToken.trim();
      } else {
        payload.code = resetCode.trim();
      }

      const res = await fetch(`${API}/deva/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseApiResponse(res);

      if (!res.ok || !data.success) {
        setForgotError(data.message || (data.errors && data.errors[0]?.message) || 'Failed to reset password. Please check your verification code.');
      } else {
        setResetSuccessInfo({
          account: data.data?.account || employeeId.trim(),
          changedAt: data.data?.changedAt || new Date().toISOString(),
          savedPassword: newResetPassword,
        });
        setForgotStep('success');
      }
    } catch {
      setForgotError('Could not reach server. Please check your connection.');
    } finally {
      setForgotLoading(false);
    }
  };

  // ── Finish Reset and Proceed to Login ──
  const handleFinishReset = () => {
    setNewResetPassword('');
    setConfirmResetPassword('');
    setResetCode('');
    setResetToken('');
    setResetSuccessInfo(null);
    setForgotStep('request');
    setAuthMode('password');
    setLoginError('');
  };

  const [logoLoaded, setLogoLoaded] = useState(false);
  const pub = process.env.PUBLIC_URL || '';

  // Countdown timer for resend cooldown
  useEffect(() => {
    if (resendCooldown <= 0) return;
    cooldownTimer.current = setTimeout(() => setResendCooldown(c => c - 1), 1000);
    return () => clearTimeout(cooldownTimer.current);
  }, [resendCooldown]);

  // Focus first OTP box when entering OTP step
  useEffect(() => {
    if (authMode === 'otp' && step === 'otp' && otpRefs.current[0]) {
      setTimeout(() => otpRefs.current[0]?.focus(), 80);
    }
  }, [authMode, step]);

  // Background email delivery verification for proactive feedback
  useEffect(() => {
    if (authMode !== 'otp' || step !== 'otp' || !employeeId.trim()) return;
    let pollCount = 0;
    const maxPolls = 10;
    let pollTimer = null;

    const checkDeliveryStatus = async () => {
      try {
        const res = await fetch(`${API}/deva/auth/otp-status?employeeId=${encodeURIComponent(employeeId.trim())}`);
        const data = await parseApiResponse(res);
        if (data.success && data.data) {
          const { deliveryStatus, deliveryError } = data.data;
          if (deliveryStatus === 'failed') {
            const cleanError = deliveryError || 'Unable to deliver OTP email. Please click Resend or contact administrator.';
            setVerifyError(cleanError);
            setResendCooldown(0); // Allow immediate retry
            return;
          }
          if (deliveryStatus === 'sent') {
            return; // Confirmed delivered
          }
        }
      } catch {
        // Non-blocking network check
      }

      pollCount += 1;
      if (pollCount < maxPolls && step === 'otp') {
        pollTimer = setTimeout(checkDeliveryStatus, 2500);
      }
    };

    pollTimer = setTimeout(checkDeliveryStatus, 2000);
    return () => clearTimeout(pollTimer);
  }, [authMode, step, employeeId, resendCooldown]);

  // ── Password Login Handler ──
  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    if (loginLoading) return;
    setLoginError('');

    const trimmedId = employeeId.trim();
    if (!trimmedId) {
      setLoginError('Please enter your Employee ID.');
      return;
    }
    if (!password) {
      setLoginError('Please enter your password (default: registered mobile number).');
      return;
    }

    setLoginLoading(true);
    try {
      const res = await fetch(`${API}/deva/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: trimmedId, password }),
      });
      const data = await parseApiResponse(res);

      if (!res.ok || !data.success) {
        setLoginError(data.message || 'Login failed. Please check your credentials.');
      } else if (data.data?.token && data.data?.user) {
        const { token, user } = data.data;

        // If force password change is active, prompt with modal (with skip option)
        if (user.forcePasswordChange) {
          setTempAuthData(data.data);
          setShowForceChange(true);
        } else {
          localStorage.setItem('wlm_token', token);
          localStorage.setItem('wlm_user', JSON.stringify(user));
          onLogin(user);
        }
      } else {
        setLoginError('Invalid response from server. Please try again.');
      }
    } catch {
      setLoginError('Could not reach server. Please check your connection.');
    } finally {
      setLoginLoading(false);
    }
  };

  // ── Force Password Change Submit ──
  const handleForceChangeSubmit = async (e) => {
    e.preventDefault();
    if (forceLoading) return;
    setForceError('');

    if (forceNewPassword.length < 8) {
      setForceError('New password must be at least 8 characters.');
      return;
    }
    if (forceNewPassword !== forceConfirmPassword) {
      setForceError('New password and confirm password do not match.');
      return;
    }
    if (forceNewPassword === password) {
      setForceError('New password must be different from your current default password.');
      return;
    }

    setForceLoading(true);
    try {
      const res = await fetch(`${API}/deva/auth/change-password`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${tempAuthData.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          currentPassword: password,
          newPassword: forceNewPassword,
        }),
      });
      const data = await parseApiResponse(res);

      if (!res.ok || !data.success) {
        setForceError(data.message || 'Failed to update password.');
      } else {
        const finalToken = data.data?.token || tempAuthData.token;
        const finalUser = data.data?.user || { ...tempAuthData.user, forcePasswordChange: false };
        localStorage.setItem('wlm_token', finalToken);
        localStorage.setItem('wlm_user', JSON.stringify(finalUser));
        setShowForceChange(false);
        onLogin(finalUser);
      }
    } catch {
      setForceError('Could not reach server. Please try again.');
    } finally {
      setForceLoading(false);
    }
  };

  // ── Skip Force Password Change ──
  const handleSkipForceChange = () => {
    if (!tempAuthData) return;
    localStorage.setItem('wlm_token', tempAuthData.token);
    localStorage.setItem('wlm_user', JSON.stringify(tempAuthData.user));
    setShowForceChange(false);
    onLogin(tempAuthData.user);
  };

  // ── Step 1: Request OTP ──
  const handleSendOtp = async (e) => {
    e.preventDefault();
    if (sendLoading) return;
    setSendError('');
    if (!employeeId.trim()) {
      setSendError('Please enter your Employee ID.');
      return;
    }
    setSendLoading(true);
    try {
      const res = await fetch(`${API}/deva/auth/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: employeeId.trim() }),
      });
      const data = await parseApiResponse(res);
      if (!res.ok || !data.success) {
        setSendError(data.message || 'Failed to send OTP. Please try again.');
      } else {
        setMaskedEmail(data.data?.maskedEmail || '');
        setOtpDigits(Array(OTP_LENGTH).fill(''));
        setVerifyError('');
        setResendCooldown(data.data?.cooldownSeconds || 60);
        setStep('otp');
      }
    } catch {
      setSendError('Could not reach server. Please check your connection.');
    } finally {
      setSendLoading(false);
    }
  };

  // ── Step 2: Verify OTP ──
  const handleVerifyOtp = async (e, directOtp) => {
    if (e) e.preventDefault();
    if (verifyStatus === 'verifying' || verifyStatus === 'success') return;
    const otp = directOtp || otpDigits.join('');
    if (otp.length < OTP_LENGTH) {
      setVerifyStatus('error');
      setVerifyError(`Please enter the full ${OTP_LENGTH}-digit OTP.`);
      return;
    }
    setVerifyError('');
    setVerifyStatus('verifying');
    try {
      const res = await fetch(`${API}/deva/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: employeeId.trim(), otp }),
      });
      const data = await parseApiResponse(res);
      if (!res.ok || !data.success) {
        setVerifyStatus('error');
        setVerifyError(data.message || 'Invalid OTP. Please try again.');
        setOtpDigits(Array(OTP_LENGTH).fill(''));
        setTimeout(() => otpRefs.current[0]?.focus(), 50);
      } else {
        setVerifyStatus('success');
        setTimeout(() => {
          localStorage.setItem('wlm_token', data.data.token);
          localStorage.setItem('wlm_user', JSON.stringify(data.data.user));
          onLogin(data.data.user);
        }, 1200);
      }
    } catch {
      setVerifyStatus('error');
      setVerifyError('Could not reach server. Please check your connection.');
    }
  };

  // ── OTP digit input handlers ──
  const handleOtpDigit = (index, value) => {
    const digit = value.replace(/\D/g, '').slice(-1);
    const next = [...otpDigits];
    next[index] = digit;
    setOtpDigits(next);
    setVerifyError('');

    if (digit && index < OTP_LENGTH - 1) {
      otpRefs.current[index + 1]?.focus();
    }
    if (digit && index === OTP_LENGTH - 1 && next.every(d => d !== '')) {
      setTimeout(() => handleVerifyOtp(null, next.join('')), 50);
    }
  };

  const handleOtpKeyDown = (index, e) => {
    if (e.key === 'Backspace') {
      if (otpDigits[index]) {
        const next = [...otpDigits];
        next[index] = '';
        setOtpDigits(next);
      } else if (index > 0) {
        otpRefs.current[index - 1]?.focus();
      }
    }
    if (e.key === 'ArrowLeft' && index > 0) otpRefs.current[index - 1]?.focus();
    if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) otpRefs.current[index + 1]?.focus();
  };

  const handleOtpPaste = (e) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!pasted) return;
    const next = Array(OTP_LENGTH).fill('');
    pasted.split('').forEach((ch, i) => { next[i] = ch; });
    setOtpDigits(next);
    const focusIndex = Math.min(pasted.length, OTP_LENGTH - 1);
    otpRefs.current[focusIndex]?.focus();
    if (pasted.length === OTP_LENGTH) {
      setTimeout(() => handleVerifyOtp(null, next.join('')), 50);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || sendLoading) return;
    setSendError('');
    setVerifyError('');
    setSendLoading(true);
    try {
      const res = await fetch(`${API}/deva/auth/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: employeeId.trim() }),
      });
      const data = await parseApiResponse(res);
      if (!res.ok || !data.success) {
        setVerifyError(data.message || 'Failed to resend OTP.');
      } else {
        setMaskedEmail(data.data?.maskedEmail || maskedEmail);
        setOtpDigits(Array(OTP_LENGTH).fill(''));
        setResendCooldown(data.data?.cooldownSeconds || 60);
        setTimeout(() => otpRefs.current[0]?.focus(), 80);
      }
    } catch {
      setVerifyError('Could not reach server.');
    } finally {
      setSendLoading(false);
    }
  };

  const wrapperBg = { backgroundImage: `url('${pub}/image.webp')` };

  return (
    <div className="wlm-wrapper" style={wrapperBg}>
      <div className="wlm-card">

        {/* Left Panel */}
        <div className="wlm-left">
          <span className="shape circle-outline top-right" />
          <span className="shape triangle-outline bottom-left" />
          <span className="shape diamond-outline mid-right" />
          <span className="shape circle-sm bottom-right" />
          <div className="avatar-container">
            <div className="wlm-logo-wrap">
              <img
                src={`${pub}/logo.webp`}
                alt="WLM Logo"
                className={`wlm-logo-img${logoLoaded ? ' wlm-logo-loaded' : ''}`}
                onLoad={() => setLogoLoaded(true)}
                onError={() => console.error('Logo failed to load from:', `${pub}/logo.webp`)}
                fetchpriority="high"
              />
            </div>
            {isMobile ? (
              <div className="wlm-mobile-brand-copy">
                <div className="wlm-brand-kicker-row">
                  <span className="wlm-brand-kicker">VFSTR · Dept. of CSE</span>
                  <span className="wlm-secure-chip">Secured</span>
                </div>
                <h1 className="wlm-mobile-brand-name">Faculty Workload Portal</h1>
              </div>
            ) : (
              <>
                <div className="wlm-desktop-brand-badge">VFSTR · Department of CSE</div>
                <div className="wlm-dev-credit">
                  <img
                    src={`${pub}/developer.webp`}
                    alt="Chanikya Chowdary Samineni"
                    className="wlm-dev-avatar"
                    width="44"
                    height="44"
                  />
                  <div className="wlm-dev-meta">
                    <span className="wlm-dev-label">✦ Developed by ✦</span>
                    <a
                      href="https://my-profile-ruby-eta.vercel.app/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="wlm-dev-name"
                    >Chanikya Chowdary Samineni</a>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right Panel */}
        <div className="wlm-right">
          {!isMobile && <div className="wlm-site-name">Faculty Work Load Management</div>}

          {/* ── Mode Switcher Tabs ── */}
          <div className="wlm-auth-tabs">
            <button
              type="button"
              className={`wlm-auth-tab ${authMode === 'password' ? 'active' : ''}`}
              onClick={() => { setAuthMode('password'); setLoginError(''); }}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
              </svg>
              Password Login
            </button>
            <button
              type="button"
              className={`wlm-auth-tab ${authMode === 'otp' ? 'active' : ''}`}
              onClick={() => { setAuthMode('otp'); setSendError(''); setVerifyError(''); }}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
                <polyline points="22,6 12,13 2,6"/>
              </svg>
              OTP via Email
            </button>
            {authMode === 'forgot' && (
              <button
                type="button"
                className="wlm-auth-tab active is-reset-tab"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 2l-2 2m-1-1l-3 3m2-2l-3 3m2-2l-3 3M7 11a5 5 0 1 1 5 5H7v-5z"/>
                </svg>
                Reset Password
              </button>
            )}
          </div>

          {/* ════════════════════════════════════════════════
              MODE A: PASSWORD LOGIN (Default / Primary)
             ════════════════════════════════════════════════ */}
          {authMode === 'password' && (
            <>
              <div className="wlm-form-head">
                <h2 className="wlm-title">Member Login</h2>
                <p className="wlm-subtitle">
                  Sign in with your <strong className="wlm-sub-highlight">Employee ID</strong> and password.
                </p>
              </div>

              <form className="wlm-form" onSubmit={handlePasswordLogin}>
                {/* Employee ID */}
                <div className="wlm-field-block">
                  <label htmlFor="wlm-login-id" className="wlm-field-label">Employee ID</label>
                  <div className="wlm-input-group">
                    <span className="wlm-input-icon">
                      <UserFieldIcon />
                    </span>
                    <input
                      id="wlm-login-id"
                      type="text"
                      placeholder="Enter Employee ID"
                      value={employeeId}
                      onChange={e => setEmployeeId(e.target.value)}
                      className="wlm-input"
                      required
                      autoFocus={!isMobile}
                      autoComplete="username"
                    />
                  </div>
                </div>

                {/* Password Input */}
                <div className="wlm-field-block">
                  <div className="wlm-label-row">
                    <label htmlFor="wlm-login-pw" className="wlm-field-label">Password</label>
                    <button
                      type="button"
                      className="wlm-inline-link-btn wlm-forgot-cta"
                      onClick={() => { setAuthMode('forgot'); setForgotStep('request'); setResetToken(''); setForgotError(''); }}
                    >
                      Forgot Password?
                    </button>
                  </div>
                  <div className="wlm-input-group">
                    <span className="wlm-input-icon">
                      <LockFieldIcon />
                    </span>
                    <input
                      id="wlm-login-pw"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Default: Registered Mobile No"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      onKeyUp={e => setCapsLockOn(Boolean(e.getModifierState && e.getModifierState('CapsLock')))}
                      onKeyDown={e => setCapsLockOn(Boolean(e.getModifierState && e.getModifierState('CapsLock')))}
                      className="wlm-input"
                      required
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      className="wlm-eye-btn"
                      onClick={() => setShowPassword(p => !p)}
                      tabIndex={-1}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      <EyeIcon open={showPassword} />
                    </button>
                  </div>
                </div>

                {capsLockOn && (
                  <div className="wlm-capslock-note" role="status">
                    Caps Lock is on
                  </div>
                )}

                <div className="wlm-helper-row">
                  <span className="wlm-default-hint">
                    <span className="wlm-hint-dot" aria-hidden="true" />
                    First login? Use <b>Registered Mobile No</b>
                  </span>
                  {!isMobile && (
                    <button
                      type="button"
                      className="wlm-inline-link-btn"
                      onClick={() => { setAuthMode('otp'); setStep('id'); }}
                    >
                      Login via Email OTP
                    </button>
                  )}
                </div>

                <button type="submit" className="wlm-login-btn" disabled={loginLoading}>
                  {loginLoading
                    ? <><span className="wlm-btn-spinner" /> SIGNING IN…</>
                    : 'SIGN IN'}
                </button>

                {loginError && (
                  <div className="wlm-error" role="alert">
                    <span aria-hidden="true">⚠</span>
                    <span>{loginError}</span>
                  </div>
                )}
              </form>
            </>
          )}

          {/* ════════════════════════════════════════════════
              MODE B: OTP LOGIN (Optional alternative)
             ════════════════════════════════════════════════ */}
          {authMode === 'otp' && step === 'id' && (
            <>
              <h2 className="wlm-title">OTP Login</h2>
              <p className="wlm-subtitle">
                Enter your <strong className="wlm-sub-highlight">Employee ID</strong> to receive a one-time password on your registered email.
              </p>
              <form className="wlm-form" onSubmit={handleSendOtp}>
                <div className="wlm-input-group">
                  <span className="wlm-input-icon">
                    <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
                      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                      <circle cx="12" cy="7" r="4"/>
                    </svg>
                  </span>
                  <input
                    type="text"
                    placeholder="Employee ID"
                    value={employeeId}
                    onChange={e => setEmployeeId(e.target.value)}
                    className="wlm-input"
                    required
                    autoFocus={!isMobile}
                    autoComplete="username"
                  />
                </div>

                <button type="submit" className="wlm-login-btn" disabled={sendLoading}>
                  {sendLoading
                    ? <><span className="wlm-btn-spinner" /> SENDING OTP…</>
                    : 'SEND OTP'}
                </button>

                {sendError && <p className="wlm-error">{sendError}</p>}

                <div className="wlm-center-back-row">
                  <button
                    type="button"
                    className="wlm-inline-link-btn"
                    onClick={() => { setAuthMode('password'); }}
                  >
                    ← Back to Password Login
                  </button>
                </div>
              </form>
            </>
          )}

          {authMode === 'otp' && step === 'otp' && (
            <>
              <h2 className="wlm-title">Enter OTP</h2>
              <p className="wlm-subtitle" style={{ marginBottom: '6px' }}>
                A 6-digit verification code has been sent to
              </p>
              {maskedEmail && (
                <p className="wlm-masked-email">
                  {maskedEmail}
                </p>
              )}

              <form className="wlm-form" onSubmit={handleVerifyOtp}>
                {/* OTP digit boxes */}
                <div className={`wlm-otp-wrapper status-${verifyStatus}`}>
                  <div className="wlm-otp-row" onPaste={handleOtpPaste}>
                    {otpDigits.map((digit, i) => (
                      <input
                        key={i}
                        ref={el => (otpRefs.current[i] = el)}
                        type="text"
                        inputMode="numeric"
                        maxLength={1}
                        value={digit}
                        onChange={e => handleOtpDigit(i, e.target.value)}
                        onKeyDown={e => handleOtpKeyDown(i, e)}
                        className={`wlm-otp-box${digit ? ' wlm-otp-filled' : ''}`}
                        autoComplete="one-time-code"
                        disabled={verifyStatus === 'verifying' || verifyStatus === 'success'}
                      />
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  className="wlm-login-btn"
                  disabled={verifyStatus === 'verifying' || verifyStatus === 'success' || otpDigits.join('').length < OTP_LENGTH}
                  style={{ marginTop: '8px' }}
                >
                  {verifyStatus === 'verifying'
                    ? <><span className="wlm-btn-spinner" /> VERIFYING…</>
                    : verifyStatus === 'success'
                      ? 'SUCCESS!'
                      : 'VERIFY & LOGIN'}
                </button>

                {verifyError && <p className="wlm-error">{verifyError}</p>}
              </form>

              {/* Resend + Back */}
              <div className="wlm-helper-row" style={{ marginTop: '14px' }}>
                <button
                  type="button"
                  className="wlm-inline-link-btn"
                  onClick={() => { setStep('id'); setSendError(''); setVerifyError(''); }}
                >
                  ← Change ID
                </button>
                <button
                  type="button"
                  className="wlm-inline-link-btn"
                  style={{ opacity: resendCooldown > 0 ? 0.5 : 1, cursor: resendCooldown > 0 ? 'default' : 'pointer' }}
                  onClick={handleResendOtp}
                  disabled={resendCooldown > 0 || sendLoading}
                >
                  {resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : 'Resend OTP'}
                </button>
              </div>
            </>
          )}

          {/* ════════════════════════════════════════════════
              MODE C: FORGOT / RESET PASSWORD
             ════════════════════════════════════════════════ */}
          {authMode === 'forgot' && forgotStep === 'request' && (
            <>
              <h2 className="wlm-title">Reset Password</h2>
              <p className="wlm-subtitle">
                Enter your <strong className="wlm-sub-highlight">Employee ID</strong> to receive a 6-digit verification code.
              </p>

              <form className="wlm-form" onSubmit={handleRequestReset}>
                <div className="wlm-input-group">
                  <span className="wlm-input-icon">
                    <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
                      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                      <circle cx="12" cy="7" r="4"/>
                    </svg>
                  </span>
                  <input
                    type="text"
                    placeholder="Employee ID"
                    value={employeeId}
                    onChange={e => setEmployeeId(e.target.value)}
                    className="wlm-input"
                    required
                    autoFocus={!isMobile}
                    autoComplete="username"
                  />
                </div>

                <button type="submit" className="wlm-login-btn" disabled={forgotLoading} style={{ marginTop: '8px' }}>
                  {forgotLoading
                    ? <><span className="wlm-btn-spinner" /> SENDING CODE…</>
                    : 'SEND RESET CODE'}
                </button>

                {forgotError && <p className="wlm-error">{forgotError}</p>}

                <div className="wlm-center-back-row">
                  <button
                    type="button"
                    className="wlm-inline-link-btn"
                    onClick={() => { setAuthMode('password'); }}
                  >
                    ← Back to Password Login
                  </button>
                </div>
              </form>
            </>
          )}

          {authMode === 'forgot' && forgotStep === 'reset' && (
            <>
              <h2 className="wlm-title">Set New Password</h2>
              <p className="wlm-subtitle" style={{ marginBottom: '6px' }}>
                {resetToken ? 'Resetting password via authorized link for:' : 'Enter the 6-digit verification code sent to:'}
              </p>
              <p className="wlm-masked-email">
                {forgotMaskedEmail || employeeId}
              </p>

              <form className="wlm-form" onSubmit={handleConfirmReset}>
                {!resetToken && (
                  <div className="wlm-input-group">
                    <span className="wlm-input-icon">
                      <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
                        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
                      </svg>
                    </span>
                    <input
                      type="text"
                      placeholder="6-Digit Verification Code"
                      value={resetCode}
                      onChange={e => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="wlm-input"
                      maxLength={6}
                      required
                      autoFocus={!isMobile}
                    />
                  </div>
                )}

                {/* New Password */}
                <div className="wlm-input-group">
                  <span className="wlm-input-icon">
                    <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
                      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                      <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                    </svg>
                  </span>
                  <input
                    type={showNewResetPassword ? 'text' : 'password'}
                    placeholder="New Password (min 8 characters)"
                    value={newResetPassword}
                    onChange={e => setNewResetPassword(e.target.value)}
                    className="wlm-input"
                    required
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    className="wlm-eye-btn"
                    onClick={() => setShowNewResetPassword(p => !p)}
                    tabIndex={-1}
                    aria-label={showNewResetPassword ? 'Hide password' : 'Show password'}
                  >
                    <EyeIcon open={showNewResetPassword} />
                  </button>
                </div>

                {/* Password Strength Indicator */}
                {newResetPassword && (
                  <div className="wlm-strength-box">
                    <div className="wlm-strength-head">
                      <span>Strength:</span>
                      <strong style={{ color: resetPassStrength.color }}>{resetPassStrength.label}</strong>
                    </div>
                    <div className="wlm-strength-track">
                      <div style={{ width: resetPassStrength.width, height: '100%', background: resetPassStrength.color, transition: 'all 0.3s' }} />
                    </div>
                  </div>
                )}

                {/* Confirm Password */}
                <div className="wlm-input-group">
                  <span className="wlm-input-icon">
                    <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24"
                      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12"/>
                    </svg>
                  </span>
                  <input
                    type={showConfirmResetPassword ? 'text' : 'password'}
                    placeholder="Confirm New Password"
                    value={confirmResetPassword}
                    onChange={e => setConfirmResetPassword(e.target.value)}
                    className="wlm-input"
                    required
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    className="wlm-eye-btn"
                    onClick={() => setShowConfirmResetPassword(p => !p)}
                    tabIndex={-1}
                    aria-label={showConfirmResetPassword ? 'Hide password' : 'Show password'}
                  >
                    <EyeIcon open={showConfirmResetPassword} />
                  </button>
                </div>

                {confirmResetPassword && (
                  <div style={{ fontSize: '11.5px', fontWeight: 600 }}>
                    {newResetPassword === confirmResetPassword ? (
                      <span style={{ color: '#16a34a' }}>✓ Passwords match</span>
                    ) : (
                      <span style={{ color: '#dc2626' }}>✕ Passwords do not match</span>
                    )}
                  </div>
                )}

                <button type="submit" className="wlm-login-btn" disabled={forgotLoading} style={{ marginTop: '6px' }}>
                  {forgotLoading
                    ? <><span className="wlm-btn-spinner" /> UPDATING PASSWORD…</>
                    : 'RESET PASSWORD'}
                </button>

                {forgotError && <p className="wlm-error">{forgotError}</p>}

                <div className="wlm-helper-row" style={{ marginTop: '8px' }}>
                  <button
                    type="button"
                    className="wlm-inline-link-btn"
                    onClick={() => { setForgotStep('request'); setResetToken(''); setForgotError(''); }}
                  >
                    ← Change ID
                  </button>
                  <button
                    type="button"
                    className="wlm-inline-link-btn"
                    style={{ opacity: forgotCooldown > 0 ? 0.5 : 1, cursor: forgotCooldown > 0 ? 'default' : 'pointer' }}
                    onClick={handleRequestReset}
                    disabled={forgotCooldown > 0 || forgotLoading}
                  >
                    {forgotCooldown > 0 ? `Resend Code in ${forgotCooldown}s` : 'Resend Code'}
                  </button>
                </div>
              </form>
            </>
          )}

          {authMode === 'forgot' && forgotStep === 'success' && resetSuccessInfo && (
            <>
              <h2 className="wlm-title wlm-title-success">Password Reset!</h2>
              <p className="wlm-subtitle">
                Your account password has been successfully reset.
              </p>

              <div className="wlm-reset-summary">
                <div className="wlm-reset-summary-row">
                  <span className="wlm-reset-key">Account:</span>
                  <strong className="wlm-reset-val">{resetSuccessInfo.account}</strong>
                </div>
                <div className="wlm-reset-summary-row">
                  <span className="wlm-reset-key">Date &amp; Time:</span>
                  <span className="wlm-reset-time">{new Date(resetSuccessInfo.changedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</span>
                </div>
              </div>

              {/* Secure Password Reveal & Copy Box */}
              <div className="wlm-secret-wrap">
                <span className="wlm-secret-label">
                  Your New Password:
                </span>
                <div className="wlm-secret-box">
                  <input
                    type={showSuccessResetPassword ? 'text' : 'password'}
                    readOnly
                    value={resetSuccessInfo.savedPassword}
                    className="wlm-secret-input"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSuccessResetPassword(s => !s)}
                    className="wlm-secret-toggle"
                    title={showSuccessResetPassword ? 'Hide password' : 'Show password'}
                    aria-label={showSuccessResetPassword ? 'Hide password' : 'Show password'}
                  >
                    <EyeIcon open={showSuccessResetPassword} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(resetSuccessInfo.savedPassword);
                      setCopiedResetPassword(true);
                      setTimeout(() => setCopiedResetPassword(false), 2000);
                    }}
                    className={`wlm-secret-copy${copiedResetPassword ? ' is-copied' : ''}`}
                  >
                    {copiedResetPassword ? '✓ Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              {/* Requirement 3 Important Alert Box */}
              <div className="wlm-alert-warn">
                <strong>Important:</strong> Please take a screenshot of your new password for future logins and store it securely, or save it in your password manager.
              </div>

              <p className="wlm-subtitle" style={{ fontSize: '12px', marginBottom: '16px' }}>
                ✉️ A confirmation email has been sent to your registered institutional email address linked with Department of CSE, VFSTR.
              </p>

              <button
                type="button"
                className="wlm-login-btn"
                onClick={handleFinishReset}
                style={{ width: '100%', background: '#2563eb' }}
              >
                PROCEED TO SIGN IN
              </button>
            </>
          )}

          <div className="wlm-legal-bar">
            <Link to="/privacy-policy" className="wlm-legal-link">
              Privacy Policy
            </Link>
            <span className="wlm-legal-sep" aria-hidden="true">·</span>
            <Link to="/terms" className="wlm-legal-link">
              Terms &amp; Conditions
            </Link>
          </div>

        </div>
      </div>

      {isMobile && (
        <div className="wlm-dev-credit wlm-dev-credit-mobile">
          <img
            src={`${pub}/developer.webp`}
            alt="Chanikya Chowdary Samineni"
            className="wlm-dev-avatar"
            width="38"
            height="38"
          />
          <div className="wlm-dev-meta">
            <span className="wlm-dev-label">✦ Developed by ✦</span>
            <a
              href="https://my-profile-ruby-eta.vercel.app/"
              target="_blank"
              rel="noopener noreferrer"
              className="wlm-dev-name"
            >Chanikya Chowdary Samineni</a>
          </div>
        </div>
      )}

      {/* ── Force Password Change Modal (First Login with Default Mobile No) ── */}
      {showForceChange && (
        <div className="wlm-modal-overlay">
          <div className="wlm-modal">
            <h3 className="wlm-modal-title">Set Custom Password</h3>
            <p className="wlm-modal-desc">
              You are currently logging in with your default password (registered mobile number). For better account security, you may set a personal password now, or continue to your dashboard.
            </p>
            <form onSubmit={handleForceChangeSubmit}>
              <div className="wlm-input-group" style={{ marginBottom: '12px' }}>
                <input
                  type="password"
                  placeholder="New Password (min 8 characters)"
                  value={forceNewPassword}
                  onChange={e => setForceNewPassword(e.target.value)}
                  className="wlm-input"
                  style={{ background: '#f8fafc', borderColor: '#cbd5e1' }}
                  required
                  autoFocus
                />
              </div>
              <div className="wlm-input-group" style={{ marginBottom: '12px' }}>
                <input
                  type="password"
                  placeholder="Confirm New Password"
                  value={forceConfirmPassword}
                  onChange={e => setForceConfirmPassword(e.target.value)}
                  className="wlm-input"
                  style={{ background: '#f8fafc', borderColor: '#cbd5e1' }}
                  required
                />
              </div>

              {forceError && <p className="wlm-error" style={{ marginBottom: '10px' }}>{forceError}</p>}

              <div style={{ display: 'flex', gap: '10px', marginTop: '16px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="wlm-login-btn"
                  style={{ flex: '1 1 130px', background: '#64748b' }}
                  onClick={handleSkipForceChange}
                  disabled={forceLoading}
                >
                  SKIP FOR NOW
                </button>
                <button
                  type="submit"
                  className="wlm-login-btn"
                  style={{ flex: '1.2 1 160px' }}
                  disabled={forceLoading}
                >
                  {forceLoading ? 'SAVING…' : 'UPDATE PASSWORD'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default LoginPage;
