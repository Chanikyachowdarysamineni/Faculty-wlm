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

const logFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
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
