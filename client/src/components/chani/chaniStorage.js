/**
 * utils/chaniStorage.js
 *
 * Temporary, administrator-isolated, 24-hour auto-expiring client storage for CHANI.
 * - Uses browser sessionStorage only (never persisted to database).
 * - Stores minimal sanitized conversation continuity text & non-sensitive refs
 *   (never stores auth tokens, passwords, or raw faculty PII objects).
 * - Enforces expiration on init, window open, visibility/focus change, and periodic checks.
 */

const STORAGE_PREFIX = 'fwms_chani_session_v1_';
const THEME_KEY = 'fwms_chani_theme_pref';
const DEFAULT_TTL_HOURS = 24;

const getKeyForAdmin = (adminId) => {
  const cleanId = String(adminId || '').trim();
  return cleanId ? `${STORAGE_PREFIX}${cleanId}` : '';
};

const safeSessionStorage = () => {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
};

export const getChaniThemePref = () => {
  try {
    const val = localStorage.getItem(THEME_KEY);
    return val === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
};

export const setChaniThemePref = (theme) => {
  try {
    localStorage.setItem(THEME_KEY, theme === 'dark' ? 'dark' : 'light');
  } catch {}
};

/**
 * Strip heavy widget/faculty PII fields before temporary storage so sensitive employee
 * details are rendered live in memory and re-fetched from backend when needed.
 */
const sanitizeMessagesForStorage = (messages = []) =>
  (Array.isArray(messages) ? messages : [])
    .slice(-40)
    .map((m) => ({
      id: String(m.id || ''),
      role: m.role === 'user' ? 'user' : (m.role === 'system' ? 'system' : 'assistant'),
      text: String(m.text || '').slice(0, 1200),
      intent: String(m.intent || ''),
      timestamp: m.timestamp || new Date().toISOString(),
      periodLabel: m.period?.label || m.periodLabel || '',
      refEmpId: m.refEmpId ? String(m.refEmpId) : '',
      isError: Boolean(m.isError),
      retryQuery: m.retryQuery ? String(m.retryQuery).slice(0, 600) : '',
    }));

export const clearChaniSession = (adminId) => {
  const ss = safeSessionStorage();
  if (!ss) return;
  if (adminId) {
    const key = getKeyForAdmin(adminId);
    if (key) ss.removeItem(key);
  }
};

export const clearAllChaniSessions = () => {
  const ss = safeSessionStorage();
  if (!ss) return;
  const toDelete = [];
  for (let i = 0; i < ss.length; i += 1) {
    const k = ss.key(i);
    if (k && k.startsWith(STORAGE_PREFIX)) {
      toDelete.push(k);
    }
  }
  toDelete.forEach((k) => ss.removeItem(k));
};

export const purgeExpiredChaniSessions = (activeAdminId = '') => {
  const ss = safeSessionStorage();
  if (!ss) return false;
  const now = Date.now();
  const activeKey = getKeyForAdmin(activeAdminId);
  let activeExpired = false;

  const toDelete = [];
  for (let i = 0; i < ss.length; i += 1) {
    const k = ss.key(i);
    if (!k || !k.startsWith(STORAGE_PREFIX)) continue;

    // Cross-admin isolation: immediately remove any session belonging to another user
    if (activeKey && k !== activeKey) {
      toDelete.push(k);
      continue;
    }

    try {
      const parsed = JSON.parse(ss.getItem(k) || '{}');
      if (!parsed?.expiresAt || Number(parsed.expiresAt) <= now) {
        toDelete.push(k);
        if (k === activeKey) activeExpired = true;
      }
    } catch {
      toDelete.push(k);
      if (k === activeKey) activeExpired = true;
    }
  }

  toDelete.forEach((k) => ss.removeItem(k));
  return activeExpired;
};

export const loadChaniSession = (adminId) => {
  const ss = safeSessionStorage();
  const cleanId = String(adminId || '').trim();
  if (!ss || !cleanId) return null;

  purgeExpiredChaniSessions(cleanId);

  const key = getKeyForAdmin(cleanId);
  try {
    const raw = ss.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      parsed.ownerEmpId !== cleanId ||
      !parsed.expiresAt ||
      Number(parsed.expiresAt) <= Date.now()
    ) {
      ss.removeItem(key);
      return null;
    }
    return {
      createdAt: Number(parsed.createdAt),
      expiresAt: Number(parsed.expiresAt),
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      turnContext: parsed.turnContext || {},
    };
  } catch {
    ss.removeItem(key);
    return null;
  }
};

export const saveChaniSession = (adminId, { messages = [], turnContext = {}, createdAt = null }, ttlHours = DEFAULT_TTL_HOURS) => {
  const ss = safeSessionStorage();
  const cleanId = String(adminId || '').trim();
  if (!ss || !cleanId) return;

  const existing = loadChaniSession(cleanId);
  const now = Date.now();
  const ttlMs = Math.max(1, Number(ttlHours || DEFAULT_TTL_HOURS)) * 60 * 60 * 1000;
  const baseCreated = existing?.createdAt || createdAt || now;
  const expiresAt = existing?.expiresAt && existing.expiresAt > now ? existing.expiresAt : (baseCreated + ttlMs);

  // If existing session just expired, reset creation timestamp cleanly
  const isFreshCycle = expiresAt <= now;
  const finalCreated = isFreshCycle ? now : baseCreated;
  const finalExpires = isFreshCycle ? (now + ttlMs) : expiresAt;

  const record = {
    ownerEmpId: cleanId,
    createdAt: finalCreated,
    expiresAt: finalExpires,
    messages: sanitizeMessagesForStorage(messages),
    turnContext: {
      lastFacultyEmpId: turnContext?.lastFacultyEmpId ? String(turnContext.lastFacultyEmpId) : '',
      lastFacultyName: turnContext?.lastFacultyName ? String(turnContext.lastFacultyName) : '',
      lastCourseQuery: turnContext?.lastCourseQuery ? String(turnContext.lastCourseQuery) : '',
      lastProgram: turnContext?.lastProgram ? String(turnContext.lastProgram) : '',
      lastStudentYear: turnContext?.lastStudentYear ? String(turnContext.lastStudentYear) : '',
      lastSection: turnContext?.lastSection ? String(turnContext.lastSection) : '',
      lastCourseType: turnContext?.lastCourseType ? String(turnContext.lastCourseType) : '',
      lastFacultyListEmpIds: Array.isArray(turnContext?.lastFacultyListEmpIds) ? turnContext.lastFacultyListEmpIds.slice(0, 150).map(String) : null,
    },
  };

  try {
    ss.setItem(getKeyForAdmin(cleanId), JSON.stringify(record));
  } catch {
    // Storage quota exceeded: keep trimming older messages
    try {
      record.messages = record.messages.slice(-10);
      ss.setItem(getKeyForAdmin(cleanId), JSON.stringify(record));
    } catch {}
  }
};
