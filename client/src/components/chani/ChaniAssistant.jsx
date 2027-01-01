import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import DOMPurify from 'dompurify';
import API from '../../config';
import { useAuth } from '../../AuthContext';
import { useAcademicPeriod } from '../../AcademicPeriodContext';
import { authJsonHeaders } from '../../utils/apiFetchAll';
import { notifyUnauthorized } from '../../utils/authSession';
import ChaniWidgets from './ChaniWidgets';
import {
  loadChaniSession,
  saveChaniSession,
  clearChaniSession,
  clearAllChaniSessions,
  purgeExpiredChaniSessions,
  getChaniThemePref,
  setChaniThemePref,
} from './chaniStorage';
import './ChaniAssistant.css';

const QUICK_PROMPTS = [
  'Show all available programs',
  'Show third-year courses',
  'Show overloaded faculty',
  'Show total department workload',
  'Which courses are not allocated?',
  'Compare Odd and Even semester workloads',
];

const QUICK_ACTIONS = [
  { label: 'Search Faculty', mode: 'prefill', value: 'Show faculty ' },
  { label: 'Browse Programs', mode: 'query', value: 'Show all available programs' },
  { label: 'View Student Years', mode: 'query', value: 'Show third-year courses' },
  { label: 'Section Allocations', mode: 'query', value: 'Show Section A allocations' },
  { label: 'Explore Courses', mode: 'query', value: 'Show all courses' },
  { label: 'Workload Analytics', mode: 'query', value: 'Show total department workload' },
  { label: 'Pending Allocations', mode: 'query', value: 'Which courses are not allocated?' },
  { label: 'Compare Semesters', mode: 'query', value: 'Compare Odd and Even semester workloads' },
];

const renderSafeFormattedText = (rawText = '') => {
  const safe = DOMPurify.sanitize(String(rawText || ''), { ALLOWED_TAGS: [], ALLOWED_ATTR: [] });
  const lines = safe.split(/\r?\n/);

  return lines.map((line, lineIdx) => {
    const tokens = [];
    const boldRe = /\*\*(.+?)\*\*/g;
    let lastIdx = 0;
    let match;
    let partKey = 0;
    while ((match = boldRe.exec(line)) !== null) {
      if (match.index > lastIdx) {
        tokens.push(<span key={partKey++}>{line.slice(lastIdx, match.index)}</span>);
      }
      tokens.push(<strong key={partKey++}>{match[1]}</strong>);
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx < line.length) {
      tokens.push(<span key={partKey++}>{line.slice(lastIdx)}</span>);
    }

    const isBullet = /^\s*[-•]\s+/.test(line);
    if (isBullet) {
      return (
        <div key={lineIdx} className="chani-msg-bullet">
          <span>•</span>
          <div>{tokens}</div>
        </div>
      );
    }
    if (!line.trim()) {
      return <div key={lineIdx} className="chani-msg-spacer" />;
    }
    return <p key={lineIdx} className="chani-msg-para">{tokens}</p>;
  });
};

const ChaniAssistant = () => {
  const { currentUser } = useAuth();
  const { selectedAcademicYear, selectedAcademicYearId, selectedSemester } = useAcademicPeriod();
  const navigate = useNavigate();

  const [dashMode, setDashMode] = useState(() => {
    try { return sessionStorage.getItem('wlm_dash_mode') || ''; } catch { return ''; }
  });

  useEffect(() => {
    const syncDashMode = () => {
      try { setDashMode(sessionStorage.getItem('wlm_dash_mode') || ''); } catch {}
    };
    window.addEventListener('wlm:dash_mode_changed', syncDashMode);
    return () => window.removeEventListener('wlm:dash_mode_changed', syncDashMode);
  }, []);

  const adminEmpId = String(currentUser?.id || currentUser?.empId || '').trim();
  const isPureAdmin = String(currentUser?.role || '').toLowerCase() === 'admin';
  const isAdminRole =
    isPureAdmin ||
    (Boolean(currentUser?.canAccessAdmin) && dashMode !== 'faculty');

  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [sizeMode, setSizeMode] = useState('compact'); // 'compact' | 'expanded' | 'fullscreen'
  const [theme, setTheme] = useState(getChaniThemePref);
  const [unreadCount, setUnreadCount] = useState(0);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState('');
  const [messages, setMessages] = useState([]);
  const [turnContext, setTurnContext] = useState({ lastFacultyEmpId: '', lastFacultyName: '', lastCourseQuery: '' });
  const [sessionCreatedAt, setSessionCreatedAt] = useState(null);
  const [chaniRemoteEnabled, setChaniRemoteEnabled] = useState(true);
  const [historyTtlHours, setHistoryTtlHours] = useState(24);

  const abortControllerRef = useRef(null);
  const inFlightRef = useRef(false);
  const contextVersionRef = useRef(0);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const prevPeriodRef = useRef('');
  const prevAdminRef = useRef('');
  const isOpenRef = useRef(false);
  const isMinRef = useRef(false);

  useEffect(() => {
    isOpenRef.current = isOpen;
    isMinRef.current = isMinimized;
  }, [isOpen, isMinimized]);

  const pub = process.env.PUBLIC_URL || '';
  const chaniIconSrc = `${pub}/chani-agent.png`;
  const activePeriodLabel = selectedAcademicYear
    ? `${selectedAcademicYear} · ${selectedSemester || 'ODD'}`
    : 'Resolving active period…';

  // Verify backend CHANI availability & kill-switch status for authorized admin
  useEffect(() => {
    if (!isAdminRole || !adminEmpId) {
      setChaniRemoteEnabled(false);
      return undefined;
    }
    let active = true;
    fetch(`${API}/deva/chani/status`, {
      method: 'GET',
      headers: authJsonHeaders(),
    })
      .then((res) => res.json().catch(() => ({})).then((j) => ({ res, j })))
      .then(({ res, j }) => {
        if (!active) return;
        if (res.status === 401) {
          clearAllChaniSessions();
          notifyUnauthorized();
          setChaniRemoteEnabled(false);
          return;
        }
        if (res.status === 403 || res.status === 503 || j?.data?.enabled === false) {
          clearChaniSession(adminEmpId);
          setChaniRemoteEnabled(false);
          return;
        }
        if (res.ok && j?.success) {
          setChaniRemoteEnabled(j.data?.enabled !== false);
          if (j.data?.historyTtlHours) {
            setHistoryTtlHours(Number(j.data.historyTtlHours));
          }
        }
      })
      .catch(() => {});

    return () => { active = false; };
  }, [isAdminRole, adminEmpId]);

  // Enforce temporary 24h expiration & admin isolation
  const enforceExpirationCheck = useCallback(() => {
    if (!adminEmpId) return;
    const expired = purgeExpiredChaniSessions(adminEmpId);
    if (expired) {
      setMessages([]);
      setTurnContext({ lastFacultyEmpId: '', lastFacultyName: '', lastCourseQuery: '' });
      setSessionCreatedAt(null);
    }
  }, [adminEmpId]);

  // Restore valid 24h session on mount / admin change (or purge previous admin's history)
  useEffect(() => {
    if (!isAdminRole || !adminEmpId) {
      setMessages([]);
      return;
    }
    if (prevAdminRef.current && prevAdminRef.current !== adminEmpId) {
      clearChaniSession(prevAdminRef.current);
      setMessages([]);
    }
    prevAdminRef.current = adminEmpId;

    const restored = loadChaniSession(adminEmpId);
    if (restored) {
      setMessages(restored.messages || []);
      setTurnContext(restored.turnContext || { lastFacultyEmpId: '', lastFacultyName: '', lastCourseQuery: '' });
      setSessionCreatedAt(restored.createdAt || Date.now());
    } else {
      setMessages([]);
      setTurnContext({ lastFacultyEmpId: '', lastFacultyName: '', lastCourseQuery: '' });
      setSessionCreatedAt(Date.now());
    }
  }, [isAdminRole, adminEmpId]);

  // Periodic + visibility expiration guard (never rely solely on timers)
  useEffect(() => {
    if (!isAdminRole || !adminEmpId) return undefined;
    enforceExpirationCheck();

    const onVisibilityOrFocus = () => {
      if (!document.hidden) enforceExpirationCheck();
    };
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);
    const interval = setInterval(enforceExpirationCheck, 60 * 1000);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
      clearInterval(interval);
    };
  }, [isAdminRole, adminEmpId, enforceExpirationCheck]);

  // Save minimal sanitized chat continuity state on updates
  useEffect(() => {
    if (!isAdminRole || !adminEmpId || !chaniRemoteEnabled) return;
    if (messages.length === 0) return;
    saveChaniSession(adminEmpId, { messages, turnContext, createdAt: sessionCreatedAt }, historyTtlHours);
  }, [isAdminRole, adminEmpId, chaniRemoteEnabled, messages, turnContext, sessionCreatedAt, historyTtlHours]);

  // React immediately when global Academic Year or Semester changes
  useEffect(() => {
    const signature = `${selectedAcademicYearId || ''}|${selectedAcademicYear || ''}|${selectedSemester || ''}`;
    if (!prevPeriodRef.current) {
      prevPeriodRef.current = signature;
      return;
    }
    if (prevPeriodRef.current !== signature) {
      prevPeriodRef.current = signature;
      contextVersionRef.current += 1;

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setLoading(false);

      if (selectedAcademicYear) {
        setMessages((prev) => {
          if (prev.length === 0) return prev;
          return [
            ...prev,
            {
              id: `ctx_${Date.now()}`,
              role: 'system',
              text: `Context updated to ${selectedAcademicYear} (${selectedSemester === 'EVEN' ? 'Even' : 'Odd'} Semester). Previous responses retain their original period tags.`,
              timestamp: new Date().toISOString(),
            },
          ];
        });
      }
    }
  }, [selectedAcademicYearId, selectedAcademicYear, selectedSemester]);

  // Auto-scroll to latest message
  useEffect(() => {
    if (isOpen && !isMinimized && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, loading, isOpen, isMinimized]);

  // Keyboard Escape handler
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen && !isMinimized) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isMinimized]);

  // Abort pending request cleanly on unmount
  useEffect(() => () => {
    if (abortControllerRef.current) abortControllerRef.current.abort();
  }, []);

  if (!isAdminRole || !adminEmpId || !chaniRemoteEnabled) {
    return null;
  }

  const toggleOpen = () => {
    enforceExpirationCheck();
    setUnreadCount(0);
    if (!isOpen) {
      setIsOpen(true);
      setIsMinimized(false);
      setTimeout(() => inputRef.current?.focus(), 120);
    } else if (isMinimized) {
      setIsMinimized(false);
      setTimeout(() => inputRef.current?.focus(), 120);
    } else {
      setIsOpen(false);
    }
  };

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    setChaniThemePref(next);
  };

  const handleClearConversation = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    inFlightRef.current = false;
    setLoading(false);
    setMessages([]);
    setTurnContext({ lastFacultyEmpId: '', lastFacultyName: '', lastCourseQuery: '' });
    clearChaniSession(adminEmpId);
    setSessionCreatedAt(Date.now());
  };

  const appendAssistantMessage = (msg) => {
    setMessages((prev) => [...prev, msg]);
    if (!isOpenRef.current || isMinRef.current) {
      setUnreadCount((c) => c + 1);
    }
  };

  const submitQuery = async (rawQueryText) => {
    const trimmed = String(rawQueryText || '').trim();
    if (!trimmed || inFlightRef.current) return;

    enforceExpirationCheck();

    const requestCtxVersion = contextVersionRef.current;
    if (abortControllerRef.current) abortControllerRef.current.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    inFlightRef.current = true;

    const userMsg = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch(`${API}/deva/chani/query`, {
        method: 'POST',
        signal: controller.signal,
        headers: authJsonHeaders(),
        body: JSON.stringify({
          query: trimmed,
          academicYearId: selectedAcademicYearId || undefined,
          academicYear: selectedAcademicYear || undefined,
          semester: selectedSemester || undefined,
          context: turnContext,
        }),
      });

      const json = await res.json().catch(() => ({}));

      // Discard outdated responses if academic year or semester changed mid-flight
      if (controller.signal.aborted || requestCtxVersion !== contextVersionRef.current) {
        return;
      }

      if (!res.ok || !json?.success) {
        if (res.status === 401) {
          clearAllChaniSessions();
          notifyUnauthorized();
          return;
        }
        if (res.status === 503 || res.status === 403) {
          clearChaniSession(adminEmpId);
          setIsOpen(false);
          if (res.status === 503) setChaniRemoteEnabled(false);
        }
        const errMsg = json?.message || (res.status === 401
          ? 'Your session has expired. Please sign in again.'
          : res.status === 403
            ? 'Admin authorization is required for CHANI.'
            : 'Unable to retrieve response right now. Please try again.');
        appendAssistantMessage({
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: errMsg,
          isError: true,
          retryQuery: res.status >= 500 && res.status !== 503 ? trimmed : undefined,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const payload = json.data || {};
      if (payload.nextContext) {
        setTurnContext(payload.nextContext);
      }

      appendAssistantMessage({
        id: `a_${Date.now()}`,
        role: 'assistant',
        intent: payload.intent || '',
        text: payload.answer || 'Completed query.',
        widgets: payload.widgets || [],
        period: payload.period || null,
        retrievedAt: payload.retrievedAt || new Date().toISOString(),
        providerUsed: payload.providerUsed || 'deterministic-nlu',
        refEmpId: payload.nextContext?.lastFacultyEmpId || '',
        timestamp: payload.retrievedAt || new Date().toISOString(),
      });
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted || requestCtxVersion !== contextVersionRef.current) {
        return;
      }
      appendAssistantMessage({
        id: `e_${Date.now()}`,
        role: 'assistant',
        text: 'Network interruption or server timeout while querying CHANI. Check your connection and retry.',
        isError: true,
        retryQuery: trimmed,
        timestamp: new Date().toISOString(),
      });
    } finally {
      if (requestCtxVersion === contextVersionRef.current) {
        inFlightRef.current = false;
        setLoading(false);
      }
    }
  };

  const handleSelectFacultyCard = async (empId) => {
    if (!empId || inFlightRef.current) return;
    enforceExpirationCheck();

    const requestCtxVersion = contextVersionRef.current;
    if (abortControllerRef.current) abortControllerRef.current.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    inFlightRef.current = true;
    setLoading(true);

    try {
      const params = new URLSearchParams();
      if (selectedAcademicYear) params.set('academicYear', selectedAcademicYear);
      if (selectedSemester) params.set('semester', selectedSemester);
      const res = await fetch(`${API}/deva/chani/faculty/${encodeURIComponent(empId)}/bundle?${params.toString()}`, {
        method: 'GET',
        signal: controller.signal,
        headers: authJsonHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (controller.signal.aborted || requestCtxVersion !== contextVersionRef.current) return;

      if (!res.ok || !json?.success) {
        if (res.status === 401) {
          clearAllChaniSessions();
          notifyUnauthorized();
          return;
        }
        if (res.status === 503) {
          clearChaniSession(adminEmpId);
          setIsOpen(false);
          setChaniRemoteEnabled(false);
        }
        appendAssistantMessage({
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: json?.message || `Could not load details for Employee ${empId}.`,
          isError: true,
          retryQuery: res.status !== 503 ? `Show employee ${empId}` : undefined,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const payload = json.data || {};
      if (payload.nextContext) setTurnContext(payload.nextContext);

      appendAssistantMessage({
        id: `a_${Date.now()}`,
        role: 'assistant',
        intent: 'FACULTY_BUNDLE',
        text: payload.answer || `Loaded details for ${empId}.`,
        widgets: payload.widgets || [],
        period: payload.period || null,
        retrievedAt: payload.retrievedAt || new Date().toISOString(),
        refEmpId: empId,
        timestamp: payload.retrievedAt || new Date().toISOString(),
      });
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      appendAssistantMessage({
        id: `e_${Date.now()}`,
        role: 'assistant',
        text: `Failed to fetch profile bundle for Employee ${empId}.`,
        isError: true,
        retryQuery: `Show employee ${empId}`,
        timestamp: new Date().toISOString(),
      });
    } finally {
      if (requestCtxVersion === contextVersionRef.current) {
        inFlightRef.current = false;
        setLoading(false);
      }
    }
  };

  const handleCopyMessage = async (msg) => {
    try {
      const content = [
        msg.period?.label ? `[${msg.period.label}]` : '',
        msg.text || '',
      ].filter(Boolean).join('\n');
      await navigator.clipboard.writeText(content);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(''), 1800);
    } catch {}
  };

  const handleNavigateRoute = (path) => {
    setSizeMode('compact');
    setIsOpen(false);
    navigate(path);
  };

  return (
    <div className="chani-root" data-chani-theme={theme}>
      {/* Chat Panel */}
      {isOpen && !isMinimized && (
        <section
          className={`chani-panel chani-size-${sizeMode}`}
          role="dialog"
          aria-label="CHANI Intelligent Faculty Workload Assistant"
        >
          <header className="chani-header">
            <div className="chani-header-brand">
              <img
                src={chaniIconSrc}
                alt="CHANI"
                className="chani-header-avatar"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
              />
              <div className="chani-header-titles">
                <div className="chani-header-name">
                  CHANI
                  <span className="chani-ro-pill" title="Strictly read-only assistant">Read-Only</span>
                </div>
                <div className="chani-header-sub">Intelligent Faculty Workload Assistant</div>
              </div>
            </div>

            <div className="chani-header-controls">
              <button
                type="button"
                className="chani-icon-btn"
                onClick={toggleTheme}
                title={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
                aria-label="Toggle CHANI theme"
              >
                {theme === 'dark' ? '☀' : '☾'}
              </button>
              <button
                type="button"
                className="chani-icon-btn chani-hide-xs"
                onClick={() => setSizeMode(s => s === 'expanded' ? 'compact' : 'expanded')}
                title={sizeMode === 'expanded' ? 'Compact view' : 'Expand panel'}
                aria-label="Expand or compact CHANI"
              >
                {sizeMode === 'expanded' ? '◧' : '◩'}
              </button>
              <button
                type="button"
                className="chani-icon-btn"
                onClick={() => setSizeMode(s => s === 'fullscreen' ? 'compact' : 'fullscreen')}
                title={sizeMode === 'fullscreen' ? 'Exit fullscreen' : 'Fullscreen'}
                aria-label="Toggle fullscreen CHANI"
              >
                {sizeMode === 'fullscreen' ? '🗗' : '⛶'}
              </button>
              <button
                type="button"
                className="chani-icon-btn"
                onClick={() => setIsMinimized(true)}
                title="Minimize"
                aria-label="Minimize CHANI"
              >
                —
              </button>
              <button
                type="button"
                className="chani-icon-btn"
                onClick={() => setIsOpen(false)}
                title="Close (Esc)"
                aria-label="Close CHANI"
              >
                ✕
              </button>
            </div>
          </header>

          {/* Active Context + Quick Controls Bar */}
          <div className="chani-context-bar">
            <div className="chani-context-badge" title="Scoped to active academic period">
              <span className="chani-live-dot" />
              <span>{activePeriodLabel}</span>
            </div>
            {turnContext.lastFacultyEmpId && (
              <div className="chani-context-ref" title="Active conversation subject">
                Active: <strong>{turnContext.lastFacultyName || turnContext.lastFacultyEmpId}</strong>
              </div>
            )}
            <button
              type="button"
              className="chani-clear-btn"
              onClick={handleClearConversation}
              disabled={messages.length === 0 && !loading}
              title="Clear temporary chat session"
            >
              Clear Chat
            </button>
          </div>

          {/* Context-Aware Quick Actions Strip */}
          <div className="chani-quickbar" role="toolbar" aria-label="CHANI quick actions">
            {QUICK_ACTIONS.map((qa) => (
              <button
                key={qa.label}
                type="button"
                className="chani-quick-chip"
                disabled={loading}
                onClick={() => {
                  if (qa.mode === 'prefill') {
                    setInput(qa.value);
                    setTimeout(() => inputRef.current?.focus(), 20);
                  } else {
                    submitQuery(qa.value);
                  }
                }}
              >
                {qa.label}
              </button>
            ))}
          </div>

          {/* Messages Scroll Area */}
          <div className="chani-body">
            {messages.length === 0 && (
              <div className="chani-welcome">
                <img
                  src={chaniIconSrc}
                  alt="CHANI Agent"
                  className="chani-welcome-img"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
                <h3>Ask CHANI anything about workloads</h3>
                <p>
                  Read-only intelligent assistant scoped to <strong>{activePeriodLabel}</strong>. Search faculty by ID or name, inspect allocations, or analyse imbalances.
                </p>
                <div className="chani-prompt-chips">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="chani-chip-btn"
                      onClick={() => submitQuery(q)}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => {
              if (m.role === 'system') {
                return (
                  <div key={m.id} className="chani-system-divider">
                    <span>{m.text}</span>
                  </div>
                );
              }
              if (m.role === 'user') {
                return (
                  <div key={m.id} className="chani-msg-row chani-msg-user">
                    <div className="chani-bubble chani-bubble-user">
                      {m.text}
                    </div>
                  </div>
                );
              }
              return (
                <div key={m.id} className="chani-msg-row chani-msg-assistant">
                  <div className={`chani-bubble chani-bubble-assistant ${m.isError ? 'chani-bubble-error' : ''}`}>
                    <div className="chani-msg-text">
                      {renderSafeFormattedText(m.text)}
                    </div>

                    {Array.isArray(m.widgets) && m.widgets.length > 0 && (
                      <ChaniWidgets
                        widgets={m.widgets}
                        retrievedAt={m.retrievedAt}
                        onSelectFaculty={handleSelectFacultyCard}
                        onSelectSection={(sec) => {
                          if (!sec) return;
                          submitQuery(`Show ${sec.program || ''} Year ${sec.studentYear} Section ${sec.section} allocations`.trim());
                        }}
                        onNavigateRoute={handleNavigateRoute}
                      />
                    )}

                    {/* Restored minimal session prompt helper */}
                    {(!m.widgets || m.widgets.length === 0) && m.refEmpId && !m.isError && (
                      <div className="chani-action-row">
                        <button type="button" className="chani-link-btn" onClick={() => handleSelectFacultyCard(m.refEmpId)}>
                          Reload Live Details ({m.refEmpId})
                        </button>
                      </div>
                    )}

                    <div className="chani-msg-actions">
                      {m.period?.label && <span className="chani-msg-period">{m.period.label}</span>}
                      <button
                        type="button"
                        className="chani-mini-btn"
                        onClick={() => handleCopyMessage(m)}
                      >
                        {copiedId === m.id ? '✓ Copied' : 'Copy'}
                      </button>
                      {m.isError && m.retryQuery && (
                        <button
                          type="button"
                          className="chani-mini-btn chani-retry-btn"
                          onClick={() => submitQuery(m.retryQuery)}
                        >
                          ↻ Retry
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {loading && (
              <div className="chani-msg-row chani-msg-assistant">
                <div className="chani-bubble chani-bubble-assistant chani-typing-bubble">
                  <span className="chani-typing-dots">
                    <i /><i /><i />
                  </span>
                  <span>CHANI is retrieving live records…</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input Composer */}
          <form
            className="chani-composer"
            onSubmit={(e) => {
              e.preventDefault();
              submitQuery(input);
            }}
          >
            <input
              ref={inputRef}
              type="text"
              className="chani-input"
              placeholder={`Ask about ${activePeriodLabel}…`}
              value={input}
              maxLength={600}
              disabled={loading}
              onChange={(e) => setInput(e.target.value)}
            />
            <button
              type="submit"
              className="chani-send-btn"
              disabled={!input.trim() || loading}
              aria-label="Send message to CHANI"
            >
              {loading ? '…' : '➤'}
            </button>
          </form>
        </section>
      )}

      {/* Floating Launcher Button */}
      <button
        type="button"
        className={`chani-fab ${isOpen && !isMinimized ? 'chani-fab-active' : ''}`}
        onClick={toggleOpen}
        aria-label="Ask CHANI"
        title="Ask CHANI"
      >
        <span className="chani-fab-tooltip">Ask CHANI</span>
        <img
          src={chaniIconSrc}
          alt="Ask CHANI"
          className="chani-fab-img"
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
        />
        {unreadCount > 0 && (
          <span className="chani-unread-badge" aria-label={`${unreadCount} unread response`}>
            {unreadCount}
          </span>
        )}
      </button>
    </div>
  );
};

export default ChaniAssistant;
