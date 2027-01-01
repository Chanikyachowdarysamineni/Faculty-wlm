'use strict';

const { body, validationResult, param, query } = require('express-validator');
const { isValidConfigValue } = require('../utils/configManager');
const Designation = require('../models/Designation');
const { matchTaDesignation, resolveAllowMainFaculty } = require('../utils/designationUtils');
const { normalizeYear } = require('../utils/courseUtils');
const logger = require('../utils/logger');

const { sendError } = require('../utils/response');
const MESSAGES = require('../utils/messages');

/**
 * Validation middleware error handler
 * Use this after validation chains to return errors
 */
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    logger.warn('Validation Error', { errors: errors.array(), path: req.originalUrl, ip: req.ip });
    const formattedErrors = errors.array().map((err) => ({
      field: err.path || err.param,
      message: err.msg,
    }));
    return sendError(res, MESSAGES.VALIDATION_FAILED || 'Validation failed', 400, { errors: formattedErrors });
  }
  next();
};

/**
 * ═══════════════════════════════════════════════════════════
 * WORKLOAD VALIDATORS
 * ═══════════════════════════════════════════════════════════
 */

const CANONICAL_YEARS = ['1', '2', '3', '4', '5', '6', 'I', 'II', 'III', 'IV', 'V', 'VI', 'M.TECH_I', 'M.TECH_II', 'OTHER', 'ALL'];

const parseHoursValidator = (label) => (
  body(label)
    .optional({ nullable: true, checkFalsy: true })
    .custom((value) => {
      if (value === undefined || value === null || String(value).trim() === '') return true;
      const num = Number(value);
      if (!Number.isInteger(num) || num < 0 || num > 100) {
        throw new Error(`${label} must be an integer between 0 and 100`);
      }
      return true;
    })
);

const validateWorkloadCreate = [
  body('empId')
    .trim()
    .notEmpty()
    .withMessage('Employee ID is required')
    .isLength({ min: 1, max: 50 })
    .withMessage('Employee ID must be 1-50 characters'),

  body('courseId')
    .custom((value) => {
      const num = Number(value);
      // Allow 0 for '__other__' courses, but require >= 1 for real courses
      if (num === 0) return true; // __other__ course
      if (!Number.isInteger(num) || num < 1) {
        throw new Error('Valid course ID is required (must be 0 or integer >= 1)');
      }
      return true;
    }),

  body('year')
    .trim()
    .notEmpty()
    .withMessage('Year is required')
    .custom(async (value) => {
      // Normalize year first so variants like 'M.Tech I', 'M.Tech-I', '1st Year' match canonical formats
      const normalized = normalizeYear(value);
      const upperNorm = String(normalized || '').trim().toUpperCase();
      const upperRaw = String(value || '').trim().toUpperCase();
      const valid =
        await isValidConfigValue('years', normalized) ||
        await isValidConfigValue('years', upperRaw) ||
        CANONICAL_YEARS.includes(upperNorm) ||
        CANONICAL_YEARS.includes(upperRaw);
      if (!valid) throw new Error('Invalid year according to system configuration.');
      return true;
    }),

  body('section')
    .trim()
    .notEmpty()
    .withMessage('Section is required'),

  parseHoursValidator('manualL'),
  parseHoursValidator('manualT'),
  parseHoursValidator('manualP'),

  handleValidationErrors,
];

// C-6/M-1: validateWorkloadUpdate uses separate optional validators
// so partial updates (only some fields sent) work correctly,
// and handleValidationErrors is called exactly once.
const validateWorkloadUpdate = [
  param('id')
    .isMongoId()
    .withMessage('Invalid workload ID'),

  // All body fields are optional for updates (partial update support)
  body('empId')
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Employee ID must be 1-50 characters'),

  body('courseId')
    .optional({ nullable: true, checkFalsy: true })
    .custom((value) => {
      const num = Number(value);
      if (num === 0) return true;
      if (!Number.isInteger(num) || num < 1) {
        throw new Error('Valid course ID is required (must be 0 or integer >= 1)');
      }
      return true;
    }),

  body('year')
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .custom(async (value) => {
      const normalized = normalizeYear(value);
      const upperNorm = String(normalized || '').trim().toUpperCase();
      const upperRaw = String(value || '').trim().toUpperCase();
      const valid =
        await isValidConfigValue('years', normalized) ||
        await isValidConfigValue('years', upperRaw) ||
        CANONICAL_YEARS.includes(upperNorm) ||
        CANONICAL_YEARS.includes(upperRaw);
      if (!valid) throw new Error('Invalid year according to system configuration.');
      return true;
    }),

  body('section')
    .optional({ nullable: true, checkFalsy: true })
    .trim(),

  parseHoursValidator('manualL'),
  parseHoursValidator('manualT'),
  parseHoursValidator('manualP'),

  handleValidationErrors,
];

const validateWorkloadDelete = [
  param('id')
    .isMongoId()
    .withMessage('Invalid workload ID'),

  handleValidationErrors,
];

/**
 * ═══════════════════════════════════════════════════════════
 * FACULTY VALIDATORS
 * ═══════════════════════════════════════════════════════════
 */

const validateFacultyCreate = [
  body('empId')
    .trim()
    .notEmpty()
    .withMessage('Employee ID is required')
    .matches(/^[A-Za-z0-9\-_\.@]{3,20}$/)
    .withMessage('Employee ID must be 3-20 characters (alphanumeric, hyphens, underscores, periods, @ allowed)'),

  body('name')
    .trim()
    .notEmpty()
    .withMessage('Name is required')
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be 2-100 characters'),

  body('email')
    .optional({ checkFalsy: true })
    .trim()
    .if((value) => value && String(value).trim() !== '')
    .isEmail()
    .withMessage('Valid email address is required'),

  body('mobile')
    .optional({ checkFalsy: true })
    .trim()
    .if((value) => value && String(value).trim() !== '' && String(value).trim().toLowerCase() !== 'n/a')
    .custom((value) => {
      const stripped = String(value).replace(/\D/g, '');
      if (stripped.length !== 10) throw new Error('Mobile number must be exactly 10 digits');
      return true;
    }),

  body('designation')
    .trim()
    .notEmpty()
    .withMessage('Designation is required')
    .custom(async (value) => {
      const escaped = String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let valid = await Designation.findOne({ name: new RegExp(`^${escaped}$`, 'i') });
      if (!valid) {
        const matchedTa = matchTaDesignation(value);
        if (matchedTa) {
          valid = await Designation.findOneAndUpdate(
            { name: matchedTa },
            {
              $setOnInsert: {
                name: matchedTa,
                category: 'TA_INSTRUCTOR',
                allowMainFaculty: resolveAllowMainFaculty(null, matchedTa),
                isEnabled: true,
                order: 99,
              },
            },
            { upsert: true, new: true }
          );
        }
      }
      if (!valid) throw new Error('Invalid designation.');
      return true;
    }),

  body('department')
    .optional({ checkFalsy: true })
    .trim()
    .if((value) => value && String(value).trim() !== '')
    .isLength({ min: 2, max: 50 })
    .withMessage('Department must be 2-50 characters')
    .matches(/^[A-Za-z0-9\s\-&.,'()]+$/)
    .withMessage('Department must contain only letters, numbers, spaces, and common separators'),

  body('joiningDate')
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage('Joining date must be a valid ISO8601 date'),

  body('relievingDate')
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage('Relieving date must be a valid ISO8601 date')
    .custom((value, { req }) => {
      if (value && req.body.joiningDate) {
        if (new Date(value) < new Date(req.body.joiningDate)) {
          throw new Error('Relieving date cannot be earlier than joining date.');
        }
      }
      return true;
    }),

  handleValidationErrors,
];

const validateFacultyUpdate = [
  // Only validate body fields, not the URL parameter
  body('name')
    .optional({ checkFalsy: true })
    .trim()
    .if((value) => value && String(value).trim() !== '')
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be 2-100 characters'),

  body('email')
    .optional({ checkFalsy: true })
    .trim()
    .if((value) => value && String(value).trim() !== '')
    .isEmail()
    .withMessage('Valid email address is required'),

  body('mobile')
    .optional({ checkFalsy: true })
    .trim()
    .if((value) => value && String(value).trim() !== '' && String(value).trim().toLowerCase() !== 'n/a')
    .custom((value) => {
      const stripped = String(value).replace(/\D/g, '');
      if (stripped.length !== 10) throw new Error('Mobile number must be exactly 10 digits');
      return true;
    }),

  body('designation')
    .optional({ checkFalsy: true })
    .trim()
    .if((value) => value && String(value).trim() !== '')
    .isLength({ min: 2, max: 100 })
    .withMessage('Designation must be 2-100 characters')
    .custom(async (value) => {
      const escaped = String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      let valid = await Designation.findOne({ name: new RegExp(`^${escaped}$`, 'i') });
      if (!valid) {
        const matchedTa = matchTaDesignation(value);
        if (matchedTa) {
          valid = await Designation.findOneAndUpdate(
            { name: matchedTa },
            {
              $setOnInsert: {
                name: matchedTa,
                category: 'TA_INSTRUCTOR',
                allowMainFaculty: resolveAllowMainFaculty(null, matchedTa),
                isEnabled: true,
                order: 99,
              },
            },
            { upsert: true, new: true }
          );
        }
      }
      if (!valid) throw new Error('Invalid designation.');
      return true;
    }),

  body('department')
    .optional({ checkFalsy: true })
    .trim()
    .if((value) => value && String(value).trim() !== '')
    .isLength({ min: 2, max: 50 })
    .withMessage('Department must be 2-50 characters')
    .matches(/^[A-Za-z0-9\s\-&.,'()]+$/)
    .withMessage('Department must contain only letters, numbers, spaces, and common separators'),

  body('slNo')
    .optional({ checkFalsy: true })
    .if((value) => value !== undefined && value !== null && value !== '')
    .isInt({ min: 1 })
    .withMessage('Serial number must be a positive integer'),

  body('joiningDate')
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage('Joining date must be a valid ISO8601 date'),

  body('relievingDate')
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage('Relieving date must be a valid ISO8601 date')
    .custom((value, { req }) => {
      if (value && req.body.joiningDate) {
        if (new Date(value) < new Date(req.body.joiningDate)) {
          throw new Error('Relieving date cannot be earlier than joining date.');
        }
      }
      return true;
    }),

  handleValidationErrors,
];

/**
 * ═══════════════════════════════════════════════════════════
 * COURSE VALIDATORS
 * ═══════════════════════════════════════════════════════════
 */

const validateCourseCreate = [
  body('program')
    .trim()
    .notEmpty()
    .withMessage('Program is required'),

  body('courseType')
    .trim()
    .notEmpty()
    .withMessage('Course type is required'),

  body('subjectCode')
    .trim()
    .notEmpty()
    .withMessage('Subject code is required')
    .isLength({ min: 2, max: 100 })
    .withMessage('Subject code must be 2-100 characters'),

  body('subjectName')
    .trim()
    .notEmpty()
    .withMessage('Subject name is required')
    .isLength({ min: 2, max: 500 })
    .withMessage('Subject name must be 2-500 characters'),

  body('shortName')
    .trim()
    .notEmpty()
    .withMessage('Short name is required')
    .isLength({ min: 2, max: 100 })
    .withMessage('Short name must be 2-100 characters'),

  body('L')
    .isInt({ min: 0, max: 100 })
    .withMessage('Lecture hours (L) must be an integer between 0 and 100')
    .toInt(),

  body('T')
    .isInt({ min: 0, max: 100 })
    .withMessage('Tutorial hours (T) must be an integer between 0 and 100')
    .toInt(),

  body('P')
    .isInt({ min: 0, max: 100 })
    .withMessage('Practical hours (P) must be an integer between 0 and 100')
    .toInt(),

  body('C')
    .isInt({ min: 0, max: 50 })
    .withMessage('Credits (C) must be an integer between 0 and 50')
    .toInt(),

  body('year')
    .optional({ checkFalsy: true })
    .trim(),

  handleValidationErrors,
];

/**
 * ═══════════════════════════════════════════════════════════
 * PAGINATION VALIDATORS
 * ═══════════════════════════════════════════════════════════
 */

const validatePagination = [
  query('page')
    .optional({ checkFalsy: true })
    .isInt({ min: 1 })
    .withMessage('Page must be >= 1')
    .toInt(),

  query('limit')
    .optional({ checkFalsy: true })
    .isInt({ min: 1, max: 1000 })
    .withMessage('Limit must be 1-1000')
    .toInt(),

  handleValidationErrors,
];

/**
 * ═══════════════════════════════════════════════════════════
 * SEARCH VALIDATORS
 * ═══════════════════════════════════════════════════════════
 */

const validateSearch = [
  query('q')
    .trim()
    .notEmpty()
    .withMessage('Search query is required')
    .isLength({ min: 2, max: 100 })
    .withMessage('Search query must be 2-100 characters'),

  handleValidationErrors,
];

/**
 * ═══════════════════════════════════════════════════════════
 * SUBMISSION VALIDATORS
 * ═══════════════════════════════════════════════════════════
 */

const validateSubmissionCreate = [
  body('empId')
    .trim()
    .notEmpty()
    .withMessage('Employee ID is required'),

  body('prefs')
    .custom((value) => {
      if (!Array.isArray(value)) {
        throw new Error('Preferences must be an array');
      }
      if (value.length === 0) {
        throw new Error('At least one course must be selected');
      }
      for (const item of value) {
        const num = Number(item);
        if (!Number.isInteger(num) || num < 1) {
          throw new Error('Each course ID must be a valid number');
        }
      }
      return true;
    }),

  handleValidationErrors,
];

/**
 * ═══════════════════════════════════════════════════════════
 * AUTHENTICATION VALIDATORS
 * ═══════════════════════════════════════════════════════════
 */

const validateLogin = [
  body('employeeId')
    .trim()
    .notEmpty()
    .withMessage('Employee ID is required'),

  body('password')
    .notEmpty()
    .withMessage('Password is required'),

  handleValidationErrors,
];

const validatePasswordReset = [
  body('newPassword')
    .isLength({ min: 8 })
    .withMessage('New password must be at least 8 characters'),

  body().custom((val, { req }) => {
    const b = req.body || {};
    const hasToken = typeof b.token === 'string' && b.token.trim().length >= 16;
    const hasCodeAndEmp = typeof b.code === 'string' && b.code.trim().length >= 6 && typeof b.employeeId === 'string' && b.employeeId.trim().length > 0;
    if (!hasToken && !hasCodeAndEmp) {
      throw new Error('Valid reset token or employee ID with verification code is required');
    }
    if (b.confirmPassword && b.confirmPassword !== b.newPassword) {
      throw new Error('New password and confirm password do not match');
    }
    return true;
  }),

  handleValidationErrors,
];

const validateChangePassword = [
  body('currentPassword')
    .notEmpty()
    .withMessage('Current password is required'),

  body('newPassword')
    .isLength({ min: 8 })
    .withMessage('New password must be at least 8 characters')
    .custom((value, { req }) => {
      if (value === req.body.currentPassword) {
        throw new Error('New password must be different from current password');
      }
      if (req.body.confirmPassword && req.body.confirmPassword !== value) {
        throw new Error('New password and confirm password do not match');
      }
      return true;
    }),

  handleValidationErrors,
];

module.exports = {
  handleValidationErrors,
  // Workload validators
  validateWorkloadCreate,
  validateWorkloadUpdate,
  validateWorkloadDelete,
  // Faculty validators
  validateFacultyCreate,
  validateFacultyUpdate,
  // Course validators
  validateCourseCreate,
  // Pagination
  validatePagination,
  // Search
  validateSearch,
  // Submissions
  validateSubmissionCreate,
  // Authentication
  validateLogin,
  validatePasswordReset,
  validateChangePassword,
};
