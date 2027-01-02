/**
 * index.js — Faculty Work Load Management API Server
 *
 * Start:      node src/index.js
 * Dev mode:   npm run dev
 * Seed DB:    npm run seed
 */

'use strict';

const dns = require('dns');
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder('ipv4first');
}

const path = require('path');
const fs = require('fs');

// Load environment variables from server/.env, with fallback to root .env
const serverEnvPath = path.join(__dirname, '..', '.env');
const rootEnvPath = path.join(__dirname, '..', '..', '.env');

if (fs.existsSync(serverEnvPath)) {
  require('dotenv').config({ path: serverEnvPath });
}
if (fs.existsSync(rootEnvPath)) {
  require('dotenv').config({ path: rootEnvPath });
}
require('dotenv').config();

// Auto-default NODE_ENV to 'production' if not explicitly set (e.g. in PM2/Docker) and not in tests
if (!process.env.NODE_ENV || process.env.NODE_ENV === 'undefined') {
  const isTest = process.argv.some(arg => arg.includes('jest') || arg.includes('mocha'));
  process.env.NODE_ENV = isTest ? 'test' : 'production';
}

const isServerless = Boolean(
  process.env.VERCEL ||
  process.env.VERCEL_ENV ||
  process.env.NOW_REGION ||
  process.env.AWS_LAMBDA_FUNCTION_NAME
);

// H-6 FIX: Import logger BEFORE env var validation so it is available if we need to log the error
const logger = require('./utils/logger');

// ── Validate Required Environment Variables ────────────────
const requiredEnvVars = isServerless
  ? ['MONGO_URI', 'JWT_SECRET']
  : ['MONGO_URI', 'JWT_SECRET', 'CLIENT_ORIGIN'];
const missingEnvVars = requiredEnvVars.filter(envVar => !process.env[envVar]);

if (missingEnvVars.length > 0) {
  console.error(`❌  MISSING REQUIRED ENVIRONMENT VARIABLES: ${missingEnvVars.join(', ')}`);
  logger.error('Please ensure all required variables are set in environment variables / .env file');
  if (!isServerless) {
    process.exit(1);
  }
}

if (isServerless && !process.env.CLIENT_ORIGIN) {
  logger.warn('CLIENT_ORIGIN is not set; using baselineAllowedOrigins only for CORS');
}

// Warn if NODE_ENV is not production in production-like environment
if (process.env.MONGO_URI?.includes('mongodb') && process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test') {
  console.warn('⚠️  NODE_ENV is not set to "production" - consider setting it for better performance');
}

const express      = require('express');
const http         = require('http');
const https        = require('https');
const cors         = require('cors');
const morgan       = require('morgan');
const helmet       = require('helmet');
const compression  = require('compression');
const mongoSanitize = require('express-mongo-sanitize');
const xss = require('xss-clean');
const emailQueue = require('./services/emailQueue');
const errorHandler = require('./middleware/errorHandler');
const { initializeRedis, isRedisReady, apiLimiter, strictLimiter } = require('./middleware/rateLimiters');
const { correlationMiddleware, requestTimeoutMiddleware } = require('./middleware/resilience');
const { idempotencyGuard } = require('./middleware/idempotency');
const { createCsrfAndOriginGuard } = require('./middleware/auth');
const { stripPrototypePollution } = require('./utils/securityUtils');

// ── Import routes ──────────────────────────────────────────
const authRoutes        = require('./routes/auth');
const facultyRoutes     = require('./routes/faculty');
const coursesRoutes     = require('./routes/courses');
const submissionsRoutes = require('./routes/submissions');
const workloadsRoutes   = require('./routes/workloads');
const settingsRoutes    = require('./routes/settings');
const statsRoutes       = require('./routes/stats');
const allocationsRoutes = require('./routes/allocations');
const courseWorkloadPlanRoutes = require('./routes/courseWorkloadPlan');

const facultyPreferencesRoutes = require('./routes/faculty-preferences');
const facultyCapacityRoutes = require('./routes/facultyCapacity');
const designationsRoutes = require('./routes/designations');
const sectionsRoutes = require('./routes/sections');
const configRoutes = require('./routes/config');
const academicYearsRoutes = require('./routes/academicYears');
const adminManagementRoutes = require('./routes/adminManagement');
const courseTypesRoutes = require('./routes/courseTypes');
const courseLoadsRoutes = require('./routes/courseLoads');
const auditLogsRoutes = require('./routes/auditLogs');
const snapshotsRoutes = require('./routes/snapshots');
const chaniRoutes = require('./routes/chani');

// ── Import WebSocket handler ────────────────────────────────
const WebSocketHandler  = require('./websocket');

// ── DB (Mongoose) ────────────────────────────────────────────
const { connect, mongoose } = require('./db');
const Setting     = require('./models/Setting');
const Faculty     = require('./models/Faculty');
const Workload    = require('./models/Workload');
const Course      = require('./models/Course');
const CourseAllocation = require('./models/CourseAllocation');
const { normalizeCourseTypeKey } = require('./utils/courseUtils'); // L-3 FIX: import instead of duplicate
const Counter = require('./models/Counter');
const PasswordResetToken = require('./models/PasswordResetToken');
const TokenBlacklist = require('./models/TokenBlacklist');
const SystemConfig = require('./models/SystemConfig');
const Submission = require('./models/Submission');
const FacultyCapacity = require('./models/FacultyCapacity');
const AcademicYear = require('./models/AcademicYear');
const AcademicYearSemester = require('./models/AcademicYearSemester');
const { syncAuthAndRBAC } = require('./utils/authSync');
const { refreshConfig } = require('./utils/configManager');

// L-2 FIX: Align Year IV sections to include 1-19 AND 51-59 (for Computing Ethics 22CS310)
// This must match the definition in workloads.js and allocations.js
const DEFAULT_SECTIONS = {
  I:   Array.from({ length: 19 }, (_, i) => String(i + 1)),
  II:  Array.from({ length: 22 }, (_, i) => String(i + 1)),
  III: Array.from({ length: 19 }, (_, i) => String(i + 1)),
  IV:  [
    ...Array.from({ length: 19 }, (_, i) => String(i + 1)),
    ...Array.from({ length: 9 }, (_, i) => String(51 + i)),
  ],
  'M.Tech_I': ['1'],
  'M.Tech_II': ['1']
};

// L-3 FIX: normalizeCourseTypeKey removed (now imported from courseUtils)

const backfillWorkloadCourseTypeKeys = async () => {
  try {
    const docs = await Workload.find(
      {
        $or: [
          { courseTypeKey: { $exists: false } },
          { courseTypeKey: null },
          { courseTypeKey: '' },
        ],
      },
      { _id: 1, courseType: 1 }
    ).lean();

    if (!docs.length) return;

    let updated = 0;
    let skipped = 0;

    for (const doc of docs) {
      const courseTypeKey = normalizeCourseTypeKey(doc.courseType);
      try {
        const result = await Workload.updateOne(
          { _id: doc._id },
          { $set: { courseTypeKey } }
        );
        if (result.modifiedCount > 0) updated += 1;
      } catch (err) {
        // If this collides with the DE unique index, keep the row unchanged and continue.
        if (Number(err?.code) === 11000) {
          skipped += 1;
          continue;
        }
        throw err;
      }
    }

    console.log(`ℹ️  Workload courseTypeKey backfill: updated=${updated}, skipped=${skipped}`);
  } catch (err) {
    // Non-blocking: skip if connection is closed or not ready
    if (err?.name === 'MongoNotConnectedError' || mongoose?.connection?.readyState === 0) return;
    console.warn(`⚠️  Workload courseTypeKey backfill warning: ${err.message}`);
  }
};

// ── App ────────────────────────────────────────────────────
const app  = express();
const PORT = parseInt(process.env.PORT || '5000', 10);

// ── Global middleware ──────────────────────────────────────
const configuredOrigins = (process.env.CLIENT_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const baselineAllowedOrigins = [
  // HTTPS (production secure)
  'https://faculty-workload-management-cse-client.onrender.com',
  'https://faculty-workload-management.onrender.com',
  'https://wlm-client.onrender.com',
  'https://faculty-workload-management-1.onrender.com',
  'https://faculty-wlm.vercel.app',
  'https://160.187.169.41',
  'https://160.187.169.41:3000',
  'https://160.187.169.41:5000',
  'http://160.187.169.41',
  'http://160.187.169.41:3000',
  'http://160.187.169.41:5000',
  // Capacitor Native Mobile App WebView origins
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  // Local development (localhost for testing)
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:3003',
  'https://localhost:3000',
  'https://localhost:3001',
  'https://localhost:3002',
  'https://localhost:3003',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
  'http://127.0.0.1:3002',
  'http://127.0.0.1:3003',
  'https://127.0.0.1:3000',
  'https://127.0.0.1:3001',
  'https://127.0.0.1:3002',
  'https://127.0.0.1:3003',
  // Local network development (192.168.x.x)
  'http://192.168.1.36:3000',
  'http://192.168.1.36:3001',
  'http://192.168.1.36:3002',
  'http://192.168.1.36:3003',
  ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []),
];

const allowedOrigins = Array.from(new Set([...configuredOrigins, ...baselineAllowedOrigins]));

// ── Helmet & Security Headers Middleware ──────────────────
// NOTE: trust proxy MUST be set before CORS so X-Forwarded-For is read correctly
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      styleSrcElem: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:', process.env.NODE_ENV === 'production' ? 'https:' : 'http:'],
      connectSrc: ["'self'", 'ws:', 'wss:', 'http:', 'https:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
  frameguard: { action: 'deny' },
  crossOriginOpenerPolicy: { policy: 'same-origin' },
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  xContentTypeOptions: true,
  xPermittedCrossDomainPolicies: { permittedPolicies: 'none' },
  hsts: process.env.NODE_ENV === 'production' ? {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  } : false,
  referrerPolicy: { policy: 'no-referrer' },
}));

app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  next();
});

const isPrivateLanOrigin = (origin = '') =>
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(
    origin
  );

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin) || isPrivateLanOrigin(origin)) {
      return cb(null, true);
    }
    // Allow all local network development IPs in development
    if (process.env.NODE_ENV !== 'production' && origin?.match(/^https?:\/\/([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+):\d+$/)) {
      return cb(null, true);
    }
    cb(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
  allowedHeaders: [
    'Authorization',
    'Content-Type',
    'X-CSRF-Token',
    'X-Academic-Year',
    'X-Semester',
    'X-Academic-Year-Id',
    'Idempotency-Key',
    'X-Correlation-Id',
  ],
  exposedHeaders: ['Content-Disposition', 'X-Correlation-Id'],
}));
// NOTE: trust proxy is set above (before CORS) — do not set it again here

// ── Production Reverse Proxy Headers ──────────────────────────
// Reverse proxy (Nginx/Apache) handles SSL termination and HTTPS redirect.
// Node runs as an internal upstream on HTTP; no redirect needed.
if (process.env.NODE_ENV === 'production') {
  app.use((req, res, next) => {
    const host = req.header('host') || '';
    if (!host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
      res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    }
    next();
  });
}

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use((req, _res, next) => {
  if (req.body && typeof req.body === 'object') req.body = stripPrototypePollution(req.body);
  if (req.query && typeof req.query === 'object') req.query = stripPrototypePollution(req.query);
  if (req.params && typeof req.params === 'object') req.params = stripPrototypePollution(req.params);
  next();
});
app.use(mongoSanitize());
app.use(xss());
// Use 'combined' format in production (structured logs), 'dev' in development
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// ── Path Rewrite Middleware for /csefaculty/deva ───────────
// Translates /csefaculty/deva/* requests to /deva/* before rate limiters and route handlers
app.use((req, _res, next) => {
  if (req.url.startsWith('/csefaculty/deva/')) {
    req.url = req.url.replace('/csefaculty/deva/', '/deva/');
  } else if (req.url === '/csefaculty/deva') {
    req.url = '/deva';
  }
  next();
});

// ── Rate Limiting ──────────────────────────────────────────
// Initialize Redis for distributed rate limiting (optional, falls back to memory)
initializeRedis().catch((err) => {
  console.warn('Redis initialization failed, using memory-based rate limiting:', err.message);
});

// Apply correlation tracking & bounded request timeout to API routes
app.use(['/deva', '/csefaculty/deva'], correlationMiddleware, requestTimeoutMiddleware());

// CSRF + Origin verification on mutating API routes
app.use('/deva/', createCsrfAndOriginGuard(allowedOrigins, isPrivateLanOrigin));

// Apply general API limiter to all /deva/ routes
app.use('/deva/', apiLimiter);

// Idempotency protection on core write endpoints when Idempotency-Key header is provided
app.use(['/deva/workloads', '/deva/allocations', '/deva/submissions', '/deva/faculty'], idempotencyGuard);

// Prevent client-side caching & restrict CORP on sensitive API responses
app.use('/deva/', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.set('Surrogate-Control', 'no-store');
  res.set('Cross-Origin-Resource-Policy', 'same-site');
  next();
});

// Apply strict limiter to sensitive write operations
app.use('/deva/workloads', (req, res, next) => {
  if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
    return strictLimiter(req, res, next);
  }
  next();
});

app.use('/deva/faculty', (req, res, next) => {
  if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
    return strictLimiter(req, res, next);
  }
  next();
});

// ── Health & Readiness Checks ──────────────────────────────
app.get(['/deva/health', '/csefaculty/deva/health'], (_req, res) => {
  const mem = process.memoryUsage();
  res.json({
    success: true,
    status: 'alive',
    message: 'WLM API is running',
    uptimeSeconds: Math.round(process.uptime()),
    dbState: mongoose.connection.readyState === 1 ? 'connected' : 'connecting',
    redisReady: isRedisReady(),
    memoryMb: Math.round(mem.rss / (1024 * 1024)),
    timestamp: new Date().toISOString(),
  });
});

app.get(['/deva/health/ready', '/csefaculty/deva/health/ready'], async (_req, res) => {
  try {
    await ensureAppInitialized();
    const pingPromise = mongoose.connection.db.admin().ping();
    const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('DB ping timeout')), 2000));
    await Promise.race([pingPromise, timeoutPromise]);
    return res.status(200).json({
      success: true,
      status: 'ready',
      db: 'connected',
      redis: isRedisReady() ? 'connected' : 'memory_fallback',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(503).json({
      success: false,
      status: 'not_ready',
      message: err.message || 'Database unavailable',
      timestamp: new Date().toISOString(),
    });
  }
});

// ── Middleware ───────────────────────────────────────────────
// L-1 FIX: Removed duplicate app.use(helmet()) which was overriding the configured helmet above
app.use(compression());

// Normalize /csefaculty/deva and /api requests to /deva
app.use((req, _res, next) => {
  if (req.url.startsWith('/csefaculty/deva')) {
    req.url = req.url.slice('/csefaculty'.length);
  } else if (req.url.startsWith('/api/')) {
    req.url = '/deva/' + req.url.slice('/api/'.length);
  }
  next();
});

// ── One-time DB & baseline app initialization (lazy in serverless, eager in server mode) ──
let isAppInitialized = false;
let appInitPromise = null;

const runAppInitialization = async () => {
  await connect();

  const shouldRunFullMigrations =
    !isServerless || process.env.RUN_SERVERLESS_MIGRATIONS === 'true';

  const dropIndexSafe = async (model, indexName) => {
    try {
      await model.collection.dropIndex(indexName);
    } catch (dropErr) {
      if (!String(dropErr?.message || '').includes('index not found')) throw dropErr;
    }
  };

  if (mongoose.connection.readyState === 1) {
    await dropIndexSafe(Workload, 'uniq_de_per_section_upto_third_year').catch(() => {});
    await dropIndexSafe(Workload, 'uniq_main_de_per_section_upto_third_year').catch(() => {});
  }

  if (shouldRunFullMigrations) {
    const syncIndexesSafe = async (model) => {
      try {
        await model.syncIndexes();
      } catch (err) {
        const isIndexOptionsConflict = Number(err?.code) === 85;
        const errMsg = String(err?.message || '');

        if (isIndexOptionsConflict && model?.modelName === 'PasswordResetToken' && errMsg.includes('expiresAt_1')) {
          await dropIndexSafe(model, 'expiresAt_1');
          await model.syncIndexes();
          return;
        }

        if (isIndexOptionsConflict && model?.modelName === 'Workload') {
          await dropIndexSafe(model, 'uniq_de_per_section_upto_third_year');
          await dropIndexSafe(model, 'uniq_main_de_per_section_upto_third_year');
          await dropIndexSafe(model, 'uniq_emp_course_year_section_role');
          await dropIndexSafe(model, 'uniq_main_per_course_section_year');
          await dropIndexSafe(model, 'uniq_ta_per_course_section_year');
          await model.syncIndexes();
          return;
        }

        if (isIndexOptionsConflict && model?.modelName === 'Faculty') {
          await dropIndexSafe(model, 'empId_1');
          await model.syncIndexes();
          return;
        }

        if (Number(err?.code) === 11000) {
          console.warn(`⚠️  Skipping index build for ${model?.modelName} due to existing duplicate keys: ${errMsg}`);
          return;
        }

        if (err?.name === 'MongoNotConnectedError' || mongoose.connection.readyState === 0) {
          return;
        }

        console.warn(`⚠️  Non-fatal index sync warning for ${model?.modelName}: ${errMsg}`);
      }
    };

    await syncIndexesSafe(Faculty);
    await syncIndexesSafe(Workload);
    await syncIndexesSafe(Course);
    await syncIndexesSafe(CourseAllocation);
    await syncIndexesSafe(Counter);
    await syncIndexesSafe(Submission);
    await syncIndexesSafe(FacultyCapacity);
    await syncIndexesSafe(PasswordResetToken);

    await backfillWorkloadCourseTypeKeys();

    // Auto-backfill CourseAllocation documents missing academicYear
    try {
      let defaultYear = process.env.DEFAULT_ACADEMIC_YEAR;
      if (!defaultYear) {
        const activeAy = await AcademicYear.findOne({ $or: [{ isCurrent: true }, { status: 'ACTIVE' }] }).lean();
        defaultYear = activeAy ? activeAy.name : '2026-2027';
      }
      await CourseAllocation.updateMany(
        {
          $or: [
            { academicYear: { $exists: false } },
            { academicYear: null },
            { academicYear: '' }
          ]
        },
        { $set: { academicYear: defaultYear } }
      );
    } catch (err) {
      if (err?.name !== 'MongoNotConnectedError' && mongoose?.connection?.readyState !== 0) {
        console.warn(`⚠️  CourseAllocation academicYear backfill warning: ${err.message}`);
      }
    }

    // Auto-repair missing auth records and initialize roles/designations
    try {
      await syncAuthAndRBAC();
    } catch (rbacErr) {
      logger.warn('Non-fatal startup syncAuthAndRBAC warning', { error: rbacErr?.message });
    }

    try {
      const currentYear = await AcademicYear.findOne({ isCurrent: true }).lean();
      if (currentYear) {
        const activeSem = await AcademicYearSemester.findOne({
          academicYearId: currentYear._id,
          $or: [{ status: 'ACTIVE' }, { semesterType: 'EVEN' }]
        }).lean();
        if (activeSem) {
          await Setting.findOneAndUpdate(
            { key: 'form_enabled' },
            { value: String(activeSem.formEnabled !== false) },
            { upsert: true }
          );
          await Setting.findOneAndUpdate(
            { key: 'edit_enabled' },
            { value: String(activeSem.editEnabled !== false) },
            { upsert: true }
          );
        }
      }
    } catch (err) {
      logger.warn('Failed to sync form_enabled / edit_enabled setting on startup', { error: err.message });
    }

    // Sync faculty designationIds dynamically
    try {
      const { syncFacultyDesignationIds } = require('./utils/designationUtils');
      await syncFacultyDesignationIds();
    } catch (desigErr) {
      logger.warn('Non-fatal startup syncFacultyDesignationIds warning', { error: desigErr?.message });
    }
  }

  // Ensure essential default settings exist (runs fast even on serverless cold starts)
  await Promise.all([
    Setting.findOneAndUpdate(
      { key: 'workloadCalculation' },
      { $setOnInsert: { key: 'workloadCalculation', value: 'auto' } },
      { upsert: true }
    ),
    Setting.findOneAndUpdate(
      { key: 'form_enabled' },
      { $setOnInsert: { key: 'form_enabled', value: 'true' } },
      { upsert: true }
    ),
    Setting.findOneAndUpdate(
      { key: 'sections_config' },
      { $setOnInsert: { key: 'sections_config', value: JSON.stringify(DEFAULT_SECTIONS) } },
      { upsert: true }
    ),
  ]).catch((err) => {
    logger.warn('Non-fatal default settings seed warning', { error: err?.message });
  });

  isAppInitialized = true;
  console.log('✅  App initialized successfully.');
};

const ensureAppInitialized = async () => {
  if (isAppInitialized && mongoose.connection.readyState === 1) {
    return;
  }
  if (!appInitPromise) {
    appInitPromise = runAppInitialization().catch((err) => {
      isAppInitialized = false;
      appInitPromise = null;
      throw err;
    });
  }
  return appInitPromise;
};

// ── API routes ─────────────────────────────────────────────
// Ensure DB & baseline configuration are ready before executing API routes (critical on serverless cold starts)
if (process.env.NODE_ENV !== 'test') {
  app.use(['/deva', '/csefaculty/deva'], async (req, res, next) => {
    if (req.path === '/health' || req.path === '/health/ready') return next();
    try {
      await ensureAppInitialized();
      return next();
    } catch (err) {
      return next(err);
    }
  });
}

// Mount on both /deva and /csefaculty/deva to guarantee seamless reverse-proxy & standalone support
const registerApiRoutes = (prefix) => {
  app.use(`${prefix}/auth`,                  authRoutes);
  app.use(`${prefix}/designations`,          designationsRoutes);
  // B-10 FIX: facultyCapacityRoutes uses /:empId/capacity sub-routes so must be mounted
  // under faculty BEFORE facultyRoutes to avoid /:empId wildcard shadowing.
  app.use(`${prefix}/faculty`,               facultyCapacityRoutes);
  app.use(`${prefix}/faculty`,               facultyRoutes);
  app.use(`${prefix}/courses`,               coursesRoutes);
  app.use(`${prefix}/submissions`,           submissionsRoutes);
  app.use(`${prefix}/workloads`,             workloadsRoutes);
  app.use(`${prefix}/settings`,              settingsRoutes);
  app.use(`${prefix}/sections`,              require('./routes/sections'));
  app.use(`${prefix}/stats`,                 statsRoutes);
  app.use(`${prefix}/allocations`,           allocationsRoutes);
  app.use(`${prefix}/course-workload-plan`,  courseWorkloadPlanRoutes);
  app.use(`${prefix}/faculty-preferences`,   facultyPreferencesRoutes);
  app.use(`${prefix}/config`,                configRoutes);
  app.use(`${prefix}/academic-years`,        academicYearsRoutes);
  app.use(`${prefix}/admin-management`,      adminManagementRoutes);
  app.use(`${prefix}/course-types`,          courseTypesRoutes);
  app.use(`${prefix}/course-loads`,          courseLoadsRoutes);
  app.use(`${prefix}/audit-logs`,            auditLogsRoutes);
  app.use(`${prefix}/snapshots`,             snapshotsRoutes);
  app.use(`${prefix}/chani`,                 chaniRoutes);
};

registerApiRoutes('/deva');
registerApiRoutes('/csefaculty/deva');

// ── Public Legal Pages (Google Play Store & Institutional Compliance) ──
const { renderLegalHtml } = require('./utils/legalPages');
app.get(['/privacy-policy', '/deva/privacy-policy'], (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(200).send(renderLegalHtml('privacy'));
});
app.get(['/terms', '/terms-and-conditions', '/deva/terms', '/deva/terms-and-conditions'], (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(200).send(renderLegalHtml('terms'));
});

// ── Serve React production build ───────────────────────────
// Express serves the frontend at /csefaculty so a single process handles everything
const clientBuildPath = path.join(__dirname, '..', '..', 'client', 'build');
if (fs.existsSync(clientBuildPath)) {
  // Never expose source maps in production even if present
  app.use('/csefaculty', (req, res, next) => {
    if (req.path.endsWith('.map')) {
      return res.status(404).end();
    }
    return next();
  });
  // Serve static assets (JS/CSS/images) under the /csefaculty base path
  app.use('/csefaculty', express.static(clientBuildPath, {
    etag: true,
    setHeaders: (res, filePath) => {
      // Never cache index.html or service workers so new deployments update immediately
      if (filePath.endsWith('.html') || filePath.endsWith('service-worker.js')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      } else if (filePath.includes(path.sep + 'static' + path.sep) || filePath.includes('/static/')) {
        // Cache hashed JS/CSS assets for 1 year
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
    }
  }));
  // Safety guard: API or WebSocket routes must NEVER return HTML
  app.use(['/csefaculty/deva', '/csefaculty/deva/*'], (_req, res) => {
    res.status(404).json({ success: false, message: 'API endpoint not found' });
  });
  app.use(['/csefaculty/ws', '/ws'], (_req, res) => {
    res.status(426).json({ success: false, message: 'Upgrade Required for WebSocket' });
  });

  // SPA fallback — all non-API routes under /csefaculty return index.html
  app.get('/csefaculty/*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(clientBuildPath, 'index.html'));
  });
  // Redirect root to the app
  app.get('/', (_req, res) => res.redirect('/csefaculty'));
  console.log(`✅  Serving React build from ${clientBuildPath}`);
} else {
  app.get('/', (_req, res) => {
    res.json({
      success: true,
      message: 'Faculty Work Load Management API is running',
      health: '/deva/health',
      timestamp: new Date().toISOString(),
    });
  });
  if (!isServerless) {
    console.warn('⚠️  React build not found — run "npm run build" in client/ to enable frontend serving');
  }
}

app.get(['/favicon.ico', '/favicon.png'], (_req, res) => res.status(204).end());

// ── 404 handler ────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Route not found.' });
});

// ── Global error handler ───────────────────────────────────
app.use(errorHandler);

// ── Process-level crash guards ────────────────────────────
// Prevent unhandled rejections / exceptions from silently killing the process
// (which would drop all in-flight HTTP connections with ERR_CONNECTION_CLOSED)
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
  if (logger && logger.error) {
    logger.error('Unhandled Promise Rejection', {
      reason: reason?.message || String(reason),
      stack: reason?.stack
    });
  }
});

process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
  if (logger && logger.error) {
    logger.error('Uncaught Exception', {
      error: err?.message || String(err),
      stack: err?.stack
    });
  }
  // Give active requests ~2 s to complete before exiting in standalone server mode
  if (!isServerless) {
    setTimeout(() => process.exit(1), 2000).unref();
  }
});

// ── Start HTTP listener immediately & keep retrying MongoDB cleanly (standalone server only) ──
if (process.env.NODE_ENV !== 'test' && !isServerless) {
  const server = http.createServer(app);
  let dbRetryTimer = null;
  let workerStarted = false;

  const scheduleDbRetry = (delayMs = 15000) => {
    if (dbRetryTimer) return;
    dbRetryTimer = setTimeout(async () => {
      dbRetryTimer = null;
      try {
        await ensureAppInitialized();
        if (!workerStarted) {
          workerStarted = true;
          emailQueue.startWorker();
        }
      } catch (retryErr) {
        console.error(`⚠️   [MongoDB] Background reconnect failed (${retryErr?.message}). Retrying in 15s...`);
        scheduleDbRetry(15000);
      }
    }, delayMs);
    if (typeof dbRetryTimer.unref === 'function') dbRetryTimer.unref();
  };

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n❌  Port ${PORT} is already in use by another process.`);
      console.error(`   If duplicate PM2 processes are running, clear them with:`);
      console.error(`   pm2 delete all && pm2 start npm --name faculty-backend -- start\n`);
    } else {
      console.error(`\n❌  HTTP Server error:`, err.message);
    }
    process.exit(1);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n✅  WLM Server running on http://0.0.0.0:${PORT}`);
    console.log(`   Auth:        POST http://localhost:${PORT}/deva/auth/login`);
    console.log(`   Faculty:     GET  http://localhost:${PORT}/deva/faculty`);
    console.log(`   Courses:     GET  http://localhost:${PORT}/deva/courses`);
    console.log(`   Submissions: GET  http://localhost:${PORT}/deva/submissions`);
    console.log(`   Workloads:   GET  http://localhost:${PORT}/deva/workloads`);
    console.log(`   Stats:       GET  http://localhost:${PORT}/deva/stats`);
    console.log(`   Health:      GET  http://localhost:${PORT}/deva/health`);
    console.log(`   WebSocket:   WS   ws://localhost:${PORT}/ws\n`);

    WebSocketHandler.initialize(server);

    // Initialize DB & startup migrations in background so HTTP server never PM2-crash-loops on DB outage
    ensureAppInitialized()
      .then(() => {
        if (!workerStarted) {
          workerStarted = true;
          emailQueue.startWorker();
        }
      })
      .catch((startupErr) => {
        console.error(`⚠️   Initial MongoDB connection unavailable: ${startupErr?.message || startupErr}`);
        console.error('ℹ️   HTTP server stays online; retrying MongoDB connection every 15s (verify Atlas IP whitelist / port 27017 firewall).');
        if (logger && logger.error) {
          logger.error('Initial DB connection failed; scheduling background retry', {
            error: startupErr?.message || String(startupErr),
          });
        }
        scheduleDbRetry(15000);
      });
  });

  // Render's load balancer holds connections for 75 s+; Node defaults to 5 s,
  // which makes Render send requests on already-closed sockets → ERR_CONNECTION_CLOSED.
  // Setting these higher than Render's timeout prevents that race condition.
  server.keepAliveTimeout = 120000; // 120 s
  server.headersTimeout   = 125000; // must be > keepAliveTimeout

  // ── Graceful shutdown (Render sends SIGTERM before container recycle) ──────
  const gracefulShutdown = (signal) => {
    console.log(`\n⚠️  ${signal} received. Closing servers…`);
    if (dbRetryTimer) clearTimeout(dbRetryTimer);

    // Stop email queue worker
    emailQueue.stopWorker().catch((err) => {
      logger.error('Error stopping email queue worker', { error: err.message });
    });

    // Close WebSocket server first
    WebSocketHandler.close();

    // Close HTTP server and MongoDB connection cleanly
    server.close(async () => {
      try {
        await mongoose.connection.close();
      } catch (_) {}
      console.log('✅  Servers and database connections closed.');
      process.exit(0);
    });

    // Force-exit after 15 s if connections don't drain
    setTimeout(() => {
      console.error('❌  Forced exit after timeout.');
      process.exit(1);
    }, 15000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT',  () => gracefulShutdown('SIGINT'));
}

module.exports = app;

