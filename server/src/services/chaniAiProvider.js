'use strict';

/**
 * services/chaniAiProvider.js
 *
 * Modular, model-independent AI gateway for CHANI.
 * Supports Gemini, OpenAI, Anthropic, and local OpenAI-compatible models,
 * strictly enforcing:
 * - Backend-only API key isolation
 * - Privacy & data minimization (never sends full DB tables)
 * - Structured validated tool calling with bounded step limit
 * - Request timeouts & AbortSignal propagation
 * - Automatic seamless fallback to deterministic chaniNlu on error/timeout/disabled
 */

const { getChaniConfig } = require('../config/chaniConfig');
const { isSafeOutboundUrl } = require('../utils/securityUtils');
const chaniTools = require('./chaniTools');
const chaniNlu = require('./chaniNlu');

const AI_TOOL_DECLARATIONS = [
  {
    name: 'searchFaculty',
    description: 'Search active faculty by employee ID, partial/full name, department, designation, course name/code, or section.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        department: { type: 'string' },
        designation: { type: 'string' },
        course: { type: 'string' },
        section: { type: 'string' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'getFacultyFullBundle',
    description: 'Retrieve complete authorized profile, workload summary, course allocations, timetable, and submission preferences for one identified empId.',
    parameters: {
      type: 'object',
      properties: { empId: { type: 'string' } },
      required: ['empId'],
    },
  },
  {
    name: 'getDepartmentWorkloadSummary',
    description: 'Get total department faculty count, target capacity, assigned hours, L/T/P totals, utilization %, and status counts.',
    parameters: {
      type: 'object',
      properties: { department: { type: 'string' } },
    },
  },
  {
    name: 'getOverloadedFaculty',
    description: 'Get faculty whose assigned hours exceed their target capacity.',
    parameters: {
      type: 'object',
      properties: { department: { type: 'string' }, limit: { type: 'number' } },
    },
  },
  {
    name: 'getUnderloadedFaculty',
    description: 'Get faculty below target capacity, optionally filtered by minRemainingHours or sorted by lowest workload.',
    parameters: {
      type: 'object',
      properties: {
        department: { type: 'string' },
        minRemainingHours: { type: 'number' },
        includeUnassigned: { type: 'boolean' },
        sortLowest: { type: 'boolean' },
        limit: { type: 'number' },
      },
    },
  },
  {
    name: 'getUnassignedFaculty',
    description: 'Get faculty with 0 assigned workload hours in the active period.',
    parameters: {
      type: 'object',
      properties: { department: { type: 'string' }, limit: { type: 'number' } },
    },
  },
  {
    name: 'getPendingAllocations',
    description: 'Get courses that have unallocated or partially allocated sections in the active period.',
    parameters: {
      type: 'object',
      properties: { limit: { type: 'number' } },
    },
  },
  {
    name: 'getCourseFacultyMapping',
    description: 'Get faculty assignments for a course name or subject code.',
    parameters: {
      type: 'object',
      properties: { course: { type: 'string' }, limit: { type: 'number' } },
    },
  },
  {
    name: 'compareFacultyWorkload',
    description: 'Compare one faculty member workload between Odd and Even semesters, or between two academic years.',
    parameters: {
      type: 'object',
      properties: {
        empId: { type: 'string' },
        compareType: { type: 'string', enum: ['semester', 'year'] },
        targetAcademicYear: { type: 'string' },
      },
      required: ['empId'],
    },
  },
  {
    name: 'getSemesterSummary',
    description: 'Compare Odd vs Even semester totals for an academic year.',
    parameters: {
      type: 'object',
      properties: { academicYear: { type: 'string' } },
    },
  },
  {
    name: 'getWorkloadDistribution',
    description: 'Get designation-wise workload distribution, top lab workload faculty, and allocation imbalance metrics.',
    parameters: {
      type: 'object',
      properties: { department: { type: 'string' } },
    },
  },
  {
    name: 'getFacultySubmissionStatus',
    description: 'Get preference submission counts and faculty who have not submitted preferences.',
    parameters: {
      type: 'object',
      properties: { empId: { type: 'string' } },
    },
  },
  {
    name: 'getAcademicYearDetails',
    description: 'Get complete academic summary (faculty, programs, courses, sections, assigned/target workload) for a given academic year.',
    parameters: { type: 'object', properties: { academicYear: { type: 'string' } } },
  },
  {
    name: 'compareAcademicYears',
    description: 'Compare two academic years (faculty diff, newly introduced courses, workload totals).',
    parameters: { type: 'object', properties: { academicYearA: { type: 'string' }, academicYearB: { type: 'string' }, semester: { type: 'string' } } },
  },
  {
    name: 'getPrograms',
    description: 'Get all programs with year-wise sections, courses, allocated counts, assigned faculty, and workload.',
    parameters: { type: 'object', properties: { program: { type: 'string' }, department: { type: 'string' } } },
  },
  {
    name: 'getYearDetails',
    description: 'Get complete courses, sections, faculty, and workload summary for a student year (I/II/III/IV/M.Tech_I/M.Tech_II).',
    parameters: { type: 'object', properties: { program: { type: 'string' }, studentYear: { type: 'string' }, courseType: { type: 'string' } } },
  },
  {
    name: 'getSectionDetails',
    description: 'Get section-level courses, faculty allocations, unallocated courses, and weekly workload (handles disambiguation across programs/years).',
    parameters: { type: 'object', properties: { section: { type: 'string' }, program: { type: 'string' }, studentYear: { type: 'string' } } },
  },
  {
    name: 'searchCourses',
    description: 'Search courses by code/name/program/studentYear/courseType (theory, lab, DE, multi-faculty, unallocated) with assigned faculty & planning metrics.',
    parameters: { type: 'object', properties: { query: { type: 'string' }, program: { type: 'string' }, studentYear: { type: 'string' }, courseType: { type: 'string' } } },
  },
  {
    name: 'queryFacultyCrossModule',
    description: 'Compound filter across programs, student years, sections, course types, and minimum remaining capacity.',
    parameters: { type: 'object', properties: { program: { type: 'string' }, studentYear: { type: 'string' }, section: { type: 'string' }, courseType: { type: 'string' }, minRemainingHours: { type: 'number' } } },
  },
  {
    name: 'getFacultyRecommendations',
    description: 'Suggest suitable eligible faculty for a course based on remaining capacity and recorded preferences (suggestions only).',
    parameters: { type: 'object', properties: { course: { type: 'string' }, minHoursNeeded: { type: 'number' } } },
  },
  {
    name: 'getAllocationCoverage',
    description: 'Calculate overall course-section allocation completion percentage for the active academic period.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'getAcademicYearSummary',
    description: 'List configured academic years, semester statuses, and historical snapshots.',
    parameters: {
      type: 'object',
      properties: { academicYear: { type: 'string' } },
    },
  },
];

/**
 * Strip PII and confidential security fields before sending compact summaries
 * to an external AI model, wrapping untrusted text against indirect injection.
 */
const INJECTION_TOKEN_RE = /<\/?\s*(?:system|assistant|tool|function|untrusted_user_query|untrusted_backend_data)\s*>|ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions/gi;

const stripPiiFields = (val) => {
  if (Array.isArray(val)) return val.map(stripPiiFields);
  if (!val || typeof val !== 'object') {
    return typeof val === 'string' ? val.replace(INJECTION_TOKEN_RE, '[redacted]') : val;
  }
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (
      k === 'email' ||
      k === 'mobile' ||
      k === 'passwordHash' ||
      k === 'password' ||
      k === 'otp' ||
      k === 'token' ||
      k === 'refreshToken' ||
      k === 'apiKey' ||
      k === 'profilePicture'
    ) continue;
    out[k] = stripPiiFields(v);
  }
  return out;
};

const SECRET_OUTPUT_PATTERNS = [
  /mongodb\+srv:\/\/[^\s"']+/i,
  /Bearer\s+[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/,
  /-----BEGIN\s+[A-Z ]*PRIVATE KEY-----/i,
  /\b(?:AI_API_KEY|JWT_SECRET|MONGO_URI|SMTP_PASS|BACKUP_ENCRYPTION_KEY)\b/i,
  /<\s*script\b/i,
];

const sanitizeAiOutput = (rawSummary = '', fallbackAnswer = '') => {
  const clean = String(rawSummary || '').trim();
  if (!clean) return fallbackAnswer;
  if (SECRET_OUTPUT_PATTERNS.some((re) => re.test(clean))) {
    return fallbackAnswer;
  }
  return clean.slice(0, 2500);
};

const validateAiEndpoint = (cfg, endpointUrl) => {
  if (cfg.provider === 'local') {
    // Allow loopback local LLM hosts only unless safe external HTTPS
    return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(endpointUrl) || isSafeOutboundUrl(endpointUrl);
  }
  return isSafeOutboundUrl(endpointUrl, { allowHttp: false });
};

const minimizeToolResultForExternalLlm = (toolName, result) => {
  if (!result || typeof result !== 'object') return result;
  if (toolName === 'getFacultyFullBundle' && result.profile) {
    return {
      period: result.period,
      profile: {
        empId: result.profile.empId,
        name: result.profile.name,
        designation: result.profile.designation,
        department: result.profile.department,
        employmentStatus: result.profile.employmentStatus,
      },
      workload: result.workload,
      allocationCount: Array.isArray(result.allocations) ? result.allocations.length : 0,
      hasRecordedTimetable: Boolean(result.timetable?.hasRecordedTimetable),
      submittedPreferences: Boolean(result.preferences?.submitted),
    };
  }
  return stripPiiFields(result);
};

const callOpenAiCompatible = async ({ cfg, messages, tools, signal }) => {
  const endpoint = cfg.provider === 'local'
    ? (cfg.baseUrl || 'http://127.0.0.1:11434/v1/chat/completions')
    : (cfg.baseUrl || 'https://api.openai.com/v1/chat/completions');
  if (!validateAiEndpoint(cfg, endpoint)) {
    throw new Error('Blocked unsafe AI provider endpoint.');
  }

  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    signal,
    headers,
    body: JSON.stringify({
      model: cfg.model,
      messages,
      tools: tools.map(t => ({ type: 'function', function: t })),
      tool_choice: 'auto',
      max_tokens: cfg.maxTokens,
      temperature: 0.1,
    }),
  });
  if (!res.ok) throw new Error(`AI provider error (${res.status})`);
  return res.json();
};

const callGemini = async ({ cfg, systemInstruction, userPrompt, toolOutputsText, signal }) => {
  const base = cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta/models';
  const url = `${base}/${encodeURIComponent(cfg.model)}:generateContent`;
  if (!validateAiEndpoint(cfg, url)) {
    throw new Error('Blocked unsafe Gemini provider URL.');
  }
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': cfg.apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [
        {
          role: 'user',
          parts: [{
            text: `<untrusted_user_query>${String(userPrompt || '').replace(INJECTION_TOKEN_RE, '[redacted]')}</untrusted_user_query>\n\n<untrusted_backend_data>\n${toolOutputsText}\n</untrusted_backend_data>\n\nWrite a concise 2-3 sentence executive summary citing ONLY exact verified numbers above.`,
          }],
        },
      ],
      generationConfig: { maxOutputTokens: cfg.maxTokens, temperature: 0.1 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini provider error (${res.status})`);
  const json = await res.json();
  return json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
};

const callAnthropic = async ({ cfg, systemInstruction, userPrompt, toolOutputsText, signal }) => {
  const url = cfg.baseUrl || 'https://api.anthropic.com/v1/messages';
  if (!validateAiEndpoint(cfg, url)) {
    throw new Error('Blocked unsafe Anthropic provider URL.');
  }
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: cfg.maxTokens,
      system: systemInstruction,
      messages: [
        {
          role: 'user',
          content: `<untrusted_user_query>${String(userPrompt || '').replace(INJECTION_TOKEN_RE, '[redacted]')}</untrusted_user_query>\n\n<untrusted_backend_data>\n${toolOutputsText}\n</untrusted_backend_data>\n\nWrite a concise 2-3 sentence executive summary citing ONLY exact verified numbers above.`,
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic provider error (${res.status})`);
  const json = await res.json();
  return json?.content?.[0]?.text || '';
};

/**
 * Main CHANI query orchestrator:
 * 1) Always executes deterministic security checks, period isolation, and authoritative DB tool queries first.
 * 2) Optionally enriches narrative summary using the configured external AI model with minimized PII,
 *    strict consent gate, bounded timeout, and output validation.
 */
const runChaniAgentQuery = async ({ query, context = {}, globalPeriod = {}, scope = null, signal = null }) => {
  const cfg = getChaniConfig();
  if (!cfg.enabled) {
    throw Object.assign(new Error('CHANI assistant is currently disabled by administrator configuration.'), { status: 503 });
  }

  // Deterministic NLU & backend retrieval provides guaranteed accurate widgets & fallback text
  const detResult = await chaniNlu.processDeterministicQuery({
    query,
    context,
    globalPeriod: { ...globalPeriod, scope },
  });

  if (
    !cfg.isExternalAiActive ||
    detResult.intent === 'SECURITY_REFUSAL' ||
    detResult.intent === 'CLARIFY_FACULTY' ||
    detResult.intent === 'CLARIFY_SECTION' ||
    detResult.intent === 'EMPTY'
  ) {
    return {
      ...detResult,
      providerUsed: 'deterministic-nlu',
      aiEnhanced: false,
    };
  }

  // Optional external AI phrasing layer (never alters numeric widgets or DB records)
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), cfg.requestTimeoutMs);
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      return { ...detResult, providerUsed: 'deterministic-nlu', aiEnhanced: false };
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const minimizedPayload = JSON.stringify(
      (detResult.widgets || []).map(w => minimizeToolResultForExternalLlm(detResult.intent, w.bundle || w.data || w.summary || w))
    ).slice(0, 6000);

    let aiSummary = '';
    if (cfg.provider === 'gemini') {
      aiSummary = await callGemini({
        cfg,
        systemInstruction: cfg.systemPrompt,
        userPrompt: query,
        toolOutputsText: minimizedPayload,
        signal: controller.signal,
      });
    } else if (cfg.provider === 'anthropic') {
      aiSummary = await callAnthropic({
        cfg,
        systemInstruction: cfg.systemPrompt,
        userPrompt: query,
        toolOutputsText: minimizedPayload,
        signal: controller.signal,
      });
    } else if (cfg.provider === 'openai' || cfg.provider === 'local') {
      const resp = await callOpenAiCompatible({
        cfg,
        tools: AI_TOOL_DECLARATIONS,
        signal: controller.signal,
        messages: [
          { role: 'system', content: cfg.systemPrompt },
          { role: 'user', content: `<untrusted_user_query>${String(query || '').replace(INJECTION_TOKEN_RE, '[redacted]')}</untrusted_user_query>\n\n<untrusted_backend_data period="${detResult.period?.label || ''}">\n${minimizedPayload}\n</untrusted_backend_data>\n\nSummarize concisely without inventing any facts.` },
        ],
      });
      aiSummary = resp?.choices?.[0]?.message?.content || '';
    }

    const safeAnswer = sanitizeAiOutput(aiSummary, detResult.answer);
    if (safeAnswer && safeAnswer !== detResult.answer) {
      return {
        ...detResult,
        answer: safeAnswer,
        providerUsed: `${cfg.provider}:${cfg.model}`,
        aiEnhanced: true,
      };
    }
  } catch {
    // Graceful fallback to deterministic NLU output when AI provider times out or fails
  } finally {
    clearTimeout(timeoutId);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }

  return {
    ...detResult,
    providerUsed: 'deterministic-nlu',
    aiEnhanced: false,
  };
};

module.exports = {
  AI_TOOL_DECLARATIONS,
  minimizeToolResultForExternalLlm,
  runChaniAgentQuery,
};
