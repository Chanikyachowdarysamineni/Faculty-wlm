const fs = require('fs');
const path = require('path');
const winston = require('winston');
const DailyRotateFile = require('winston-daily-rotate-file');

const isServerless = Boolean(
  process.env.VERCEL ||
  process.env.VERCEL_ENV ||
  process.env.NOW_REGION ||
  process.env.AWS_LAMBDA_FUNCTION_NAME ||
  process.env.VERCEL_URL
);

const SENSITIVE_LOG_KEYS = new Set([
  'password', 'newpassword', 'currentpassword', 'passwordhash',
  'token', 'jwttoken', 'otp', 'resetcode', 'secret', 'authorization', 'smtppass',
]);

const redactInfo = (obj, depth = 0) => {
  if (obj === null || obj === undefined || typeof obj !== 'object' || depth > 4) return obj;
  if (Array.isArray(obj)) return obj.map((v) => redactInfo(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = SENSITIVE_LOG_KEYS.has(String(k).toLowerCase()) ? '[REDACTED]' : redactInfo(v, depth + 1);
  }
  return out;
};

const redactSensitiveFormat = winston.format((info) => {
  for (const k of Object.keys(info)) {
    if (k === 'level' || k === 'message' || k === 'timestamp' || k === 'stack') continue;
    info[k] = SENSITIVE_LOG_KEYS.has(String(k).toLowerCase()) ? '[REDACTED]' : redactInfo(info[k]);
  }
  return info;
});

const logFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  redactSensitiveFormat(),
  winston.format.splat(),
  winston.format.json()
);

const transports = [];

// File logging is disabled on read-only serverless filesystems (e.g. Vercel /var/task)
if (!isServerless && process.env.DISABLE_FILE_LOGS !== 'true') {
  const logDir = process.env.LOG_DIR || 'logs';
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.accessSync(logDir, fs.constants.W_OK);

    transports.push(
      // Daily rotate file for general application logs
      new DailyRotateFile({
        filename: path.join(logDir, 'application-%DATE%.log'),
        datePattern: 'YYYY-MM-DD',
        zippedArchive: true,
        maxSize: '20m',
        maxFiles: '14d',
      }),
      // Daily rotate file specifically for errors
      new DailyRotateFile({
        filename: path.join(logDir, 'error-%DATE%.log'),
        datePattern: 'YYYY-MM-DD',
        level: 'error',
        zippedArchive: true,
        maxSize: '20m',
        maxFiles: '30d',
      })
    );
  } catch (err) {
    console.warn(`⚠️  File logging disabled (directory "${logDir}" not writable): ${err.message}`);
  }
}

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
  format: logFormat,
  transports,
});

// Always add Console transport so container / stdout log streams capture application logs
logger.add(
  new winston.transports.Console({
    format: winston.format.combine(
      process.env.NODE_ENV !== 'production' ? winston.format.colorize() : winston.format.uncolorize(),
      winston.format.printf(
        ({ level, message, timestamp, stack }) => `${timestamp} ${level}: ${message}${stack ? '\n' + stack : ''}`
      )
    ),
  })
);

module.exports = logger;
