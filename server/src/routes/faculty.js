/**
 * routes/faculty.js
 *
 * GET    /api/faculty          — list all faculty
 * GET    /api/faculty/:empId   — get one
 * POST   /api/faculty          — add (admin)
 * PUT    /api/faculty/:empId   — update (admin)
 * DELETE /api/faculty/:empId   — delete (admin)
 */

'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { body, validationResult } = require('express-validator');
const { mongoose } = require('../db');
const Faculty = require('../models/Faculty');
const Workload = require('../models/Workload');
const CourseAllocation = require('../models/CourseAllocation');
const Submission = require('../models/Submission');
const User = require('../models/User');
const { nextSequence } = require('../utils/counters');
const { parsePagination, buildMeta } = require('../utils/pagination');
const { requireAuth, requireAdmin, requireSelfOrAdmin } = require('../middleware/auth');
const requireAcademicPeriod = require('../middleware/academicPeriod');
const { sendSuccess, sendError, sendValidationError, sendPaginated, sendCreated, sendConflict, sendNotFound } = require('../utils/response');
const logger = require('../utils/logger');
const { validateFacultyCreate, validateFacultyUpdate, validatePagination } = require('../middleware/validators');
const { recalculateCapacity } = require('../utils/capacityUtils');
const { ADMIN_EMPLOYEE_IDS, isBootstrapAdmin, isAdminEmployeeId } = require('../config/adminConfig');
const { getDefaultCapacity, getDefaultCapacityAsync, getDesignationsFromDb, isTADesignation, resolveEffectiveCategory, resolveAllowMainFaculty } = require('../utils/designationUtils');
const { buildFacultyDateFilter, validateEmploymentDates } = require('../utils/academicPeriodUtils');
const { recordAudit } = require('../utils/auditLogger');
const { redactFacultyPiiForViewer, sanitizeCsvImportString, isSafeProfilePicture } = require('../utils/securityUtils');
const wsHandler = require('../websocket');

const router = express.Router();

const toClient = (doc) => ({
  id: doc._id?.toString() || '',
  slNo: doc.slNo || 0,
  empId: String(doc.empId || '').trim(),
  name: String(doc.name || '').trim(),
  email: String(doc.email || '').trim(),
  mobile: String(doc.mobile || '').trim() || 'N/A',
  designation: String(doc.designation || '').trim() || 'N/A',
  department: String(doc.department || '').trim() || 'CSE',
  capacity: doc.capacity ?? getDefaultCapacity(doc.designation),
  lectureHours: doc.lectureHours || 0,
  tutorialHours: doc.tutorialHours || 0,
  practicalHours: doc.practicalHours || 0,
  allocated: doc.allocated || 0,
  remaining: doc.remaining ?? getDefaultCapacity(doc.designation),
  workloadPercentage: doc.workloadPercentage || 0,
  status: doc.status || 'Available',
  joiningDate: doc.joiningDate?.toISOString() || null,
  relievingDate: doc.relievingDate?.toISOString() || null,
  createdAt: doc.createdAt?.toISOString() || null,
  updatedAt: doc.updatedAt?.toISOString() || null,
});

const buildFacultyFilter = (matchFilter = {}, periodStart = null, periodEnd = null) => {
  const hiddenIds = ADMIN_EMPLOYEE_IDS;
  const baseFilter = {
    isDeleted: { $ne: true },
    empId: { $nin: hiddenIds },
    ...matchFilter
  };

  const dateClauses = buildFacultyDateFilter(periodStart, periodEnd);
  if (dateClauses.length > 0) {
    baseFilter.$and = (baseFilter.$and || []).concat(dateClauses);
  }
  return baseFilter;
};

const buildFacultyPipeline = (matchFilter = {}, sort = { slNo: 1 }, skip = 0, limit = null, semester = null, academicYear = null, periodStart = null, periodEnd = null) => {
  const baseFilter = buildFacultyFilter(matchFilter, periodStart, periodEnd);

  const pipeline = [
    { $match: baseFilter }
  ];

  if (sort) pipeline.push({ $sort: sort });
  if (skip !== undefined && skip !== null) pipeline.push({ $skip: Number(skip) });
  if (limit !== undefined && limit !== null) pipeline.push({ $limit: Number(limit) });

  pipeline.push(
    {
      // B-1/M-8 FIX: Use pipeline-based $lookup to exclude soft-deleted and cancelled
      // workloads from faculty hour calculations. Simple $lookup joins all docs.
      $lookup: {
        from: 'workloads',
        let: { empId: '$empId' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$$empId', '$empId'] },
              isDeleted: { $ne: true },
              allocationStatus: { $nin: ['CANCELLED', 'UNALLOCATED'] },
              ...(semester ? { semester } : {}),
              ...(academicYear ? { academicYear } : {})
            }
          }
        ],
        as: 'workloads'
      }
    },
    {
      $lookup: {
        from: 'faculty_capacities',
        let: { empId: '$empId' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$$empId', '$empId'] },
              ...(semester ? { semester } : {}),
              ...(academicYear ? { academicYear } : {})
            }
          }
        ],
        as: 'capacityRecord'
      }
    },
    {
      $addFields: {
        capacityObj: { $arrayElemAt: ['$capacityRecord', 0] }
      }
    },
    {
      $addFields: {
        capacity: { 
          $ifNull: [
            "$capacityObj.capacity", 
            { $ifNull: [
                "$capacity", 
                { 
                  $cond: [
                    { $regexMatch: { input: { $ifNull: ["$designation", ""] }, regex: /teaching assistant|teaching associate|teaching instructor|^ta$/i } },
                    12,
                    18
                  ]
                }
              ] 
            }
          ] 
        },
        lectureHours: {
          $reduce: {
            input: '$workloads',
            initialValue: 0,
            in: {
              $add: [
                "$$value",
                {
                  $cond: [
                    { $eq: ["$$this.facultyRole", "TA"] },
                    0,
                    { $ifNull: ["$$this.manualL", { $ifNull: ["$$this.fixedL", 0] }] }
                  ]
                }
              ]
            }
          }
        },
        tutorialHours: {
          $reduce: {
            input: '$workloads',
            initialValue: 0,
            in: { $add: ["$$value", { $ifNull: ["$$this.manualT", { $ifNull: ["$$this.fixedT", 0] }] }] }
          }
        },
        practicalHours: {
          $reduce: {
            input: '$workloads',
            initialValue: 0,
            in: { $add: ["$$value", { $ifNull: ["$$this.manualP", { $ifNull: ["$$this.fixedP", 0] }] }] }
          }
        }
      }
    },
    {
      $addFields: {
        allocated: { $add: ["$lectureHours", "$tutorialHours", "$practicalHours"] }
      }
    },
    {
      $addFields: {
        remaining: {
          $subtract: ["$capacity", "$allocated"]
        },
        workloadPercentage: {
          $cond: {
            if: { $gt: ["$capacity", 0] },
            then: { $round: [{ $multiply: [{ $divide: ["$allocated", "$capacity"] }, 100] }, 2] },
            else: 0
          }
        }
      }
    },
    {
      $addFields: {
        status: {
          $switch: {
            branches: [
              { case: { $lt: ["$remaining", 0] }, then: 'Overloaded' },
              { case: { $eq: ["$remaining", 0] }, then: 'Full' },
              { case: { $gte: ["$workloadPercentage", 80] }, then: 'Nearly Full' }
            ],
            default: 'Available'
          }
        }
      }
    },
    {
      $project: {
        workloads: 0,
        passwordHash: 0
      }
    }
  );

  return pipeline;
};

// GET /api/faculty
router.get('/', requireAuth, requireAcademicPeriod, validatePagination, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = {};
    if (req.query.search) {
      const q = String(req.query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { empId: { $regex: q, $options: 'i' } },
        { name: { $regex: q, $options: 'i' } },
        { designation: { $regex: q, $options: 'i' } },
        { department: { $regex: q, $options: 'i' } },
      ];
    }
    const periodStart = req.academicPeriod?.periodStart || req.academicPeriod?.academicYear?.startDate;
    const periodEnd = req.academicPeriod?.periodEnd || req.academicPeriod?.academicYear?.endDate;

    // H-3: Exclude soft-deleted faculty from count (pipeline already excludes them)
    const countFilter = buildFacultyFilter(filter, periodStart, periodEnd);
    const [total, docs, desigDocs] = await Promise.all([
      Faculty.countDocuments(countFilter),
      Faculty.aggregate(buildFacultyPipeline(filter, { slNo: 1 }, skip, limit, req.academicPeriod?.academicYearSemester?.semesterType || req.query.semester, req.academicPeriod?.academicYear?.name || req.query.academicYear, periodStart, periodEnd)),
      getDesignationsFromDb(),
    ]);
    const desigModeMap = new Map();
    (desigDocs || []).forEach((dd) => {
      const cat = resolveEffectiveCategory(dd, dd.name);
      desigModeMap.set(String(dd.name || '').trim().toLowerCase(), {
        category: cat,
        allowMainFaculty: resolveAllowMainFaculty({ ...dd, category: cat }, dd.name),
      });
    });

    logger.info('Faculty listed', { userId: req.user.id, filter, total, page, limit });
    const sanitized = docs.map((d) => {
      const item = redactFacultyPiiForViewer(toClient(d), req.user);
      const key = String(item.designation || '').trim().toLowerCase();
      const mode = desigModeMap.get(key) || {
        category: isTADesignation(item.designation) ? 'TA_INSTRUCTOR' : 'FACULTY',
        allowMainFaculty: resolveAllowMainFaculty(null, item.designation),
      };
      return {
        ...item,
        category: mode.category,
        allowMainFaculty: mode.allowMainFaculty,
      };
    });
    sendPaginated(res, sanitized, { total, page, limit }, 200);
  } catch (err) {
    logger.error('Error listing faculty', { error: err.message, userId: req.user.id });
    next(err);
  }
});

// GET /api/faculty/deleted  (admin)
router.get('/deleted', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const docs = await Faculty.find({ isDeleted: true }).lean();
    sendSuccess(res, docs.map(toClient), 200);
  } catch (err) { next(err); }
});

// GET /api/faculty/:empId (IDOR protected: self or admin)
router.get('/:empId', requireAuth, requireSelfOrAdmin, requireAcademicPeriod, async (req, res, next) => {
  try {
    const semester = req.query.semester;
    const periodStart = req.academicPeriod?.periodStart || req.academicPeriod?.academicYear?.startDate;
    const periodEnd = req.academicPeriod?.periodEnd || req.academicPeriod?.academicYear?.endDate;
    const pipeline = buildFacultyPipeline({ empId: req.params.empId }, null, 0, 1, semester, req.academicPeriod?.academicYear?.name || req.query.academicYear, periodStart, periodEnd);
    const docs = await Faculty.aggregate(pipeline);
    const doc = docs[0];
    if (!doc) {
      logger.warn('Faculty member not found', { empId: req.params.empId, userId: req.user.id });
      return sendNotFound(res, 'Faculty member not found.');
    }
    logger.info('Faculty retrieved', { empId: req.params.empId, userId: req.user.id });
    sendSuccess(res, toClient(doc), 200);
  } catch (err) {
    logger.error('Error retrieving faculty', { error: err.message, empId: req.params.empId, userId: req.user.id });
    next(err);
  }
});

// POST /api/faculty  (admin)
router.post(
  '/',
  requireAuth, requireAdmin, requireAcademicPeriod,
  validateFacultyCreate,
  async (req, res, next) => {
    const mongoose = require('mongoose');
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        logger.warn('Faculty creation validation failed', { userId: req.user.id, errors: errors.array() });
        await session.abortTransaction();
        session.endSession();
        return sendValidationError(res, errors.array());
      }

      const {
        empId, name, department = 'CSE', designation, mobile = '', email = '', capacity,
        qualification = '', experience = 0, role = 'faculty', username = '',
        workingHours = '', joiningDate = null, relievingDate = null, address = '', gender = '',
        dob = null, profilePicture = '', researchArea = '', specialization = '',
        status = 'Available',
      } = req.body;

      const safeEmpId = String(empId || '').trim();
      const safeName = String(name || '').trim();
      const safeDesignation = String(designation || '').trim();
      const safeMobile = String(mobile || '').trim();
      const safeEmail = String(email || '').trim();

      if (joiningDate || relievingDate) {
        const dateVal = validateEmploymentDates(joiningDate, relievingDate);
        if (!dateVal.valid) {
          await session.abortTransaction();
          session.endSession();
          return sendError(res, dateVal.message, 400);
        }
      }

      if (profilePicture !== undefined && !isSafeProfilePicture(profilePicture)) {
        await session.abortTransaction();
        session.endSession();
        return sendError(res, 'Invalid profile picture URL or unsupported image format.', 400);
      }

      const existing = await Faculty.findOne({ empId: safeEmpId, isDeleted: { $ne: true } }).session(session);
      if (existing) {
        logger.warn('Faculty with duplicate empId attempted', { empId, userId: req.user.id });
        await session.abortTransaction();
        session.endSession();
        return sendConflict(res, 'Employee ID already exists.');
      }

      const maxDoc = await Faculty.findOne().sort({ slNo: -1 }).session(session).lean();
      const slNo = await nextSequence('faculty_slno', Number(maxDoc?.slNo || 0));

      const Designation = require('../models/Designation');
      const desigMatch = await Designation.findOne({
        name: { $regex: new RegExp(`^${safeDesignation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
      }).session(session).lean();
      const resolvedDefaultCap = capacity !== undefined ? Number(capacity) : await getDefaultCapacityAsync(safeDesignation);

      const createdDocs = await Faculty.create([{
        slNo,
        empId: safeEmpId,
        name: safeName,
        department: String(department || 'CSE').trim() || 'CSE',
        designation: safeDesignation,
        designationId: desigMatch ? desigMatch._id : null,
        capacity: resolvedDefaultCap,
        mobile: safeMobile,
        email: safeEmail,
        qualification: String(qualification || '').trim(),
        experience: Number(experience) || 0,
        role: String(role || 'faculty').trim(),
        username: String(username || '').trim(),
        workingHours: String(workingHours || '').trim(),
        joiningDate: joiningDate || null,
        relievingDate: relievingDate || null,
        address: String(address || '').trim(),
        gender: String(gender || '').trim(),
        dob: dob || null,
        profilePicture: String(profilePicture || '').trim(),
        researchArea: String(researchArea || '').trim(),
        specialization: String(specialization || '').trim(),
        status: String(status || 'Available').trim(),
      }], { session });
      const doc = createdDocs[0];

      // ── Create User account for faculty with mobile as default password ──
      const existingUser = await User.findOne({ empId: safeEmpId }).session(session);
      const isUserAdmin = Boolean(
        existingUser?.role === 'admin' ||
        existingUser?.canAccessAdmin ||
        isBootstrapAdmin(safeEmpId)
      );
      const defaultPassword = safeMobile ? safeMobile : safeEmpId;
      const passwordHash = existingUser?.passwordHash || (await bcrypt.hash(defaultPassword, 10));

      await User.findOneAndUpdate(
        { empId: safeEmpId },
        {
          $set: {
            name: safeName,
            designation: safeDesignation,
            mobile: safeMobile,
            email: safeEmail,
            passwordHash,
            role: isUserAdmin ? 'admin' : 'faculty',
            canAccessAdmin: isUserAdmin,
            forcePasswordChange: existingUser ? existingUser.forcePasswordChange : true,
            joiningDate: joiningDate || null,
            relievingDate: relievingDate || null,
            isDeleted: false,
          }
        },
        { upsert: true, new: true, session }
      );

      logger.info('User account created for faculty', { empId: doc.empId });

      await session.commitTransaction();
      session.endSession();

      logger.info('Faculty created', { empId: doc.empId, name: doc.name, userId: req.user.id });

      // Initialize semester capacity records for current academic year context
      await recalculateCapacity(doc.empId, {
        updatedBy: req.user.id,
        academicYear: req.academicPeriod?.academicYear?.name,
        semester: req.academicPeriod?.academicYearSemester?.semesterType
      });

      wsHandler.broadcast({
        type: 'faculty_updated',
        data: { action: 'create', empId: doc.empId }
      });
      sendCreated(res, toClient(doc));
    } catch (err) {
      await session.abortTransaction();
      session.endSession();
      logger.error('Error creating faculty', { error: err.message, userId: req.user.id });
      next(err);
    }
  }
);
// PUT /api/faculty/bulk-update (admin)
router.put(
  '/bulk-update',
  requireAuth, requireAdmin,
  async (req, res, next) => {
    try {
      const { updates } = req.body;
      if (!Array.isArray(updates) || updates.length === 0) {
        return sendError(res, 'Updates array is required', 400);
      }

      const bulkOps = updates.map(update => {
        const updateFields = {};
        if (update.slNo !== undefined) updateFields.slNo = Number(update.slNo);

        return {
          updateOne: {
            filter: { empId: String(update.empId).trim() },
            update: { $set: updateFields }
          }
        };
      });

      await Faculty.bulkWrite(bulkOps);
      sendSuccess(res, { count: bulkOps.length }, 200, { message: 'Bulk update successful' });
    } catch (err) {
      next(err);
    }
  }
);
// PUT /api/faculty/:empId  (admin or self)
router.put(
  '/:empId',
  requireAuth, requireSelfOrAdmin, requireAcademicPeriod,
  validateFacultyUpdate,
  async (req, res, next) => {
    const session = await mongoose.startSession();
    session.startTransaction();
    try {
      const empId = String(req.params.empId || '').trim();
      if (!empId) {
        await session.abortTransaction();
        session.endSession();
        return sendError(res, 'Invalid Employee ID', 400);
      }

      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        await session.abortTransaction();
        session.endSession();
        return sendValidationError(res, errors.array());
      }

      const {
        name, department, designation, mobile, email, slNo, capacity,
        status, role, username, qualification, experience,
        workingHours, joiningDate, relievingDate, address, gender, dob,
        profilePicture, researchArea, specialization, empId: newEmpId, semester
      } = req.body;
      const isAdmin = String(req.user.role || '').toLowerCase() === 'admin' || req.user.canAccessAdmin === true;
      const isSelf = String(req.user.id) === String(empId);

      const existingFaculty = await Faculty.findOne({ empId }).session(session).lean();
      if (!existingFaculty) {
        await session.abortTransaction();
        session.endSession();
        return sendNotFound(res, 'Faculty member not found.');
      }

      if (profilePicture !== undefined && !isSafeProfilePicture(profilePicture)) {
        await session.abortTransaction();
        session.endSession();
        return sendError(res, 'Invalid profile picture URL or unsupported image format.', 400);
      }

      // Non-admin email modification requires OTP verification via /deva/auth/request-email-change
      if (!isAdmin && email !== undefined) {
        const nextEmail = String(email || '').trim().toLowerCase();
        const currEmail = String(existingFaculty.email || '').trim().toLowerCase();
        if (nextEmail !== currEmail) {
          await session.abortTransaction();
          session.endSession();
          return sendError(res, 'Changing your email address requires password re-authentication and OTP verification.', 403);
        }
      }

      const allowedUpdates = {};
      if (mobile !== undefined) allowedUpdates.mobile = String(mobile).trim();
      if (qualification !== undefined) allowedUpdates.qualification = String(qualification).trim();
      if (experience !== undefined) allowedUpdates.experience = Number(experience);
      if (workingHours !== undefined) allowedUpdates.workingHours = String(workingHours).trim();
      if (address !== undefined) allowedUpdates.address = String(address).trim();
      if (gender !== undefined) allowedUpdates.gender = String(gender).trim();
      if (profilePicture !== undefined) allowedUpdates.profilePicture = String(profilePicture).trim();
      if (researchArea !== undefined) allowedUpdates.researchArea = String(researchArea).trim();
      if (specialization !== undefined) allowedUpdates.specialization = String(specialization).trim();

      if (isAdmin) {
        if (email !== undefined) allowedUpdates.email = String(email).trim();
        if (name !== undefined && String(name).trim()) allowedUpdates.name = String(name).trim();
        if (designation !== undefined && String(designation).trim()) {
          const desigStr = String(designation).trim();
          allowedUpdates.designation = desigStr;
          const Designation = require('../models/Designation');
          const desigMatch = await Designation.findOne({
            name: { $regex: new RegExp(`^${desigStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
          }).session(session).lean();
          if (desigMatch) allowedUpdates.designationId = desigMatch._id;
        }
        if (department !== undefined && String(department).trim()) allowedUpdates.department = String(department).trim();
        if (slNo !== undefined) allowedUpdates.slNo = Number(slNo);
        if (capacity !== undefined && !semester) allowedUpdates.capacity = Number(capacity);
        if (status !== undefined) allowedUpdates.status = String(status).trim();
        if (role !== undefined) allowedUpdates.role = String(role).trim();
        if (username !== undefined) allowedUpdates.username = String(username).trim();
        if (joiningDate !== undefined) allowedUpdates.joiningDate = joiningDate || null;
        if (relievingDate !== undefined) allowedUpdates.relievingDate = relievingDate || null;
        if (dob !== undefined) allowedUpdates.dob = dob;
        if (newEmpId !== undefined && String(newEmpId).trim() && String(newEmpId).trim() !== empId) {
          allowedUpdates.empId = String(newEmpId).trim();
        }
      }

      const effJoining = allowedUpdates.joiningDate !== undefined ? allowedUpdates.joiningDate : existingFaculty.joiningDate;
      const effRelieving = allowedUpdates.relievingDate !== undefined ? allowedUpdates.relievingDate : existingFaculty.relievingDate;
      if (effJoining || effRelieving) {
        const dateVal = validateEmploymentDates(effJoining, effRelieving);
        if (!dateVal.valid) {
          await session.abortTransaction();
          session.endSession();
          return sendError(res, dateVal.message, 400);
        }
      }

      allowedUpdates.updatedAt = new Date();

      const doc = await Faculty.findOneAndUpdate(
        { empId },
        { $set: allowedUpdates },
        { new: true, runValidators: true, session }
      ).lean();

      if (!doc) {
        await session.abortTransaction();
        session.endSession();
        return sendNotFound(res, 'Faculty member not found.');
      }

      if (allowedUpdates.mobile || allowedUpdates.name || allowedUpdates.designation || allowedUpdates.email || allowedUpdates.empId || allowedUpdates.joiningDate !== undefined || allowedUpdates.relievingDate !== undefined) {
        const userUpdates = {};
        if (allowedUpdates.name) userUpdates.name = allowedUpdates.name;
        if (allowedUpdates.designation) userUpdates.designation = allowedUpdates.designation;
        if (allowedUpdates.email !== undefined) userUpdates.email = allowedUpdates.email;
        if (allowedUpdates.empId) userUpdates.empId = allowedUpdates.empId;
        if (allowedUpdates.joiningDate !== undefined) userUpdates.joiningDate = allowedUpdates.joiningDate || null;
        if (allowedUpdates.relievingDate !== undefined) userUpdates.relievingDate = allowedUpdates.relievingDate || null;
        if (allowedUpdates.mobile !== undefined) {
          userUpdates.mobile = allowedUpdates.mobile;
          if (isAdmin && allowedUpdates.mobile.trim()) {
            const currentUserDoc = await User.findOne({ empId }).select('passwordChangedAt forcePasswordChange').session(session).lean();
            if (currentUserDoc && !currentUserDoc.passwordChangedAt && currentUserDoc.forcePasswordChange !== false) {
              userUpdates.passwordHash = await bcrypt.hash(allowedUpdates.mobile.trim(), 10);
              userUpdates.forcePasswordChange = true;
            }
          }
        }

        if (Object.keys(userUpdates).length > 0) {
          const userUpdateResult = await User.findOneAndUpdate(
            { empId },
            { $set: userUpdates },
            { new: true, runValidators: true, session }
          );
          if (!userUpdateResult) {
            // User account did not exist - auto-provision it with updated faculty details
            const facultyDoc = await Faculty.findOne({ empId }).session(session);
            if (facultyDoc) {
              const defaultPassword = String(allowedUpdates.mobile || facultyDoc.mobile || empId).trim();
              const passwordHash = await bcrypt.hash(defaultPassword, 10);
              const isUserAdmin = isBootstrapAdmin(empId);
              await User.create([{
                empId,
                name: allowedUpdates.name || facultyDoc.name,
                designation: allowedUpdates.designation || facultyDoc.designation,
                mobile: allowedUpdates.mobile !== undefined ? allowedUpdates.mobile : facultyDoc.mobile,
                email: allowedUpdates.email !== undefined ? allowedUpdates.email : facultyDoc.email,
                passwordHash,
                role: isUserAdmin ? 'admin' : 'faculty',
                canAccessAdmin: isUserAdmin,
                forcePasswordChange: true,
                joiningDate: allowedUpdates.joiningDate !== undefined ? allowedUpdates.joiningDate : facultyDoc.joiningDate,
                relievingDate: allowedUpdates.relievingDate !== undefined ? allowedUpdates.relievingDate : facultyDoc.relievingDate,
              }], { session });
              logger.info('Auto-provisioned User account during faculty update', { empId });
            }
          }
        }
      }

      // M-5: Propagate name/designation/empId changes to existing Workload records so they stay fresh
      const workloadUpdates = {};
      if (allowedUpdates.name) workloadUpdates.empName = allowedUpdates.name;
      if (allowedUpdates.designation) workloadUpdates.designation = allowedUpdates.designation;
      if (allowedUpdates.empId) workloadUpdates.empId = allowedUpdates.empId;
      if (Object.keys(workloadUpdates).length > 0) {
        await Workload.updateMany({ empId }, { $set: workloadUpdates }, { session });
        logger.info('Propagated faculty changes to workload records', { empId, workloadUpdates });
      }

      // Propagate empId/name/designation changes to CourseAllocation
      if (allowedUpdates.empId || allowedUpdates.name || allowedUpdates.designation) {
        const allocs = await CourseAllocation.find({
          $or: [
            { "lectureSlots.empId": empId },
            { "lectureSlot.empId": empId },
            { "tutorialSlots.empId": empId },
            { "practicalSlots.empId": empId }
          ]
        }).session(session);

        for (const alloc of allocs) {
          const updSlot = (s) => {
            if (s && String(s.empId) === String(empId)) {
              if (allowedUpdates.empId) s.empId = allowedUpdates.empId;
              if (allowedUpdates.name) s.empName = allowedUpdates.name;
              if (allowedUpdates.designation) s.designation = allowedUpdates.designation;
            }
          };
          if (alloc.lectureSlots) alloc.lectureSlots.forEach(updSlot);
          if (alloc.lectureSlot) updSlot(alloc.lectureSlot);
          if (alloc.tutorialSlots) alloc.tutorialSlots.forEach(updSlot);
          if (alloc.practicalSlots) alloc.practicalSlots.forEach(updSlot);

          alloc.markModified('lectureSlots');
          alloc.markModified('lectureSlot');
          alloc.markModified('tutorialSlots');
          alloc.markModified('practicalSlots');
          await alloc.save({ session });
        }
        logger.info('Propagated faculty changes to CourseAllocation', { empId, updates: allowedUpdates });
      }

      // Propagate empId/name/designation changes to Submissions
      if (allowedUpdates.empId || allowedUpdates.name || allowedUpdates.designation) {
        const subUpdates = {};
        if (allowedUpdates.empId) subUpdates.empId = allowedUpdates.empId;
        if (allowedUpdates.name) subUpdates.empName = allowedUpdates.name;
        if (allowedUpdates.designation) subUpdates.designation = allowedUpdates.designation;
        await mongoose.connection.db.collection('submissions').updateMany(
          { empId },
          { $set: subUpdates },
          { session }
        );
      }

      const targetEmpId = allowedUpdates.empId || empId;

      // Propagate empId rename to FacultyCapacity
      if (allowedUpdates.empId && allowedUpdates.empId !== empId) {
        const FacultyCapacity = require('../models/FacultyCapacity');
        await FacultyCapacity.updateMany(
          { empId },
          { $set: { empId: allowedUpdates.empId } },
          { session }
        );
      }

      // If semester is provided and capacity is updated, directly update FacultyCapacity for that period
      const effectiveSem = semester || req.academicPeriod?.academicYearSemester?.semesterType;
      const effectiveAcYear = req.academicPeriod?.academicYear?.name || req.query.academicYear || req.body?.academicYear;
      if (isAdmin && capacity !== undefined && effectiveSem) {
        const FacultyCapacity = require('../models/FacultyCapacity');
        const capQuery = { empId: targetEmpId, semester: effectiveSem };
        if (effectiveAcYear) capQuery.academicYear = effectiveAcYear;
        await FacultyCapacity.findOneAndUpdate(
          capQuery,
          { $set: { capacity: Number(capacity), ...(effectiveAcYear ? { academicYear: effectiveAcYear } : {}) } },
          { upsert: true, session }
        );
      }

      await session.commitTransaction();
      session.endSession();

      // Update semester capacities
      await recalculateCapacity(targetEmpId, {
        updatedBy: req.user.id,
        semester: effectiveSem,
        academicYear: effectiveAcYear
      });

      // M-1: Re-fetch via aggregation pipeline so response reflects accurate computed capacity fields
      const refreshSemester = req.query.semester || effectiveSem;
      const periodStart = req.academicPeriod?.periodStart || req.academicPeriod?.academicYearSemester?.startDate;
      const periodEnd = req.academicPeriod?.periodEnd || req.academicPeriod?.academicYearSemester?.endDate;
      const freshPipeline = buildFacultyPipeline({ empId: targetEmpId }, null, 0, 1, refreshSemester, effectiveAcYear, periodStart, periodEnd);
      const freshDocs = await Faculty.aggregate(freshPipeline);
      const freshDoc = freshDocs[0] || doc;

      logger.info('Faculty updated successfully', { empId, fields: Object.keys(allowedUpdates), userId: req.user.id, isSelfEdit: isSelf });
      recordAudit({
        req,
        action: 'FACULTY_UPDATE',
        resourceType: 'Faculty',
        resourceId: allowedUpdates.empId || empId,
        academicYear: effectiveAcYear,
        semester: effectiveSem,
        summary: `Updated faculty ${allowedUpdates.empId || empId} (${Object.keys(allowedUpdates).join(', ') || 'capacity'})`,
        changes: { fields: allowedUpdates, capacity },
      });
      wsHandler.broadcast({
        type: 'faculty_updated',
        data: { action: 'update', empId: allowedUpdates.empId || empId }
      });
      if (allowedUpdates.empId || allowedUpdates.name || allowedUpdates.designation || capacity !== undefined) {
        wsHandler.broadcast({ type: 'workloads_reload' });
        wsHandler.broadcast({ type: 'allocations_reload' });
      }
      sendSuccess(res, toClient(freshDoc), 200);
    } catch (err) {
      await session.abortTransaction();
      session.endSession();
      logger.error('Error updating faculty', { error: err.message, stack: err.stack, empId: req.params.empId, userId: req.user.id });
      next(err);
    }
  }
);

// DELETE /api/faculty/:empId  (admin)
router.delete('/:empId', requireAuth, requireAdmin, async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const empId = String(req.params.empId || '').trim();
    if (!empId) {
      await session.abortTransaction();
      session.endSession();
      return sendError(res, 'Employee ID is required.', 400);
    }

    const doc = await Faculty.findOneAndUpdate(
      { empId, isDeleted: { $ne: true } },
      { $set: { isDeleted: true, deletedAt: new Date() } },
      { new: true, session }
    );
    if (!doc) {
      await session.abortTransaction();
      session.endSession();
      return sendNotFound(res, 'Faculty member not found.');
    }

    const counters = { workloads: 0, submissions: 0, users: 0, allocations: 0 };

    const wlRes = await Workload.updateMany({ empId, isDeleted: { $ne: true } }, { $set: { isDeleted: true, allocationStatus: 'CANCELLED', deletedAt: new Date() } }, { session });
    counters.workloads = wlRes.modifiedCount || 0;

    const subRes = await Submission.updateMany({ empId, isDeleted: { $ne: true } }, { $set: { isDeleted: true, deletedAt: new Date() } }, { session });
    counters.submissions = subRes.modifiedCount || 0;

    const userRes = await User.updateMany({ empId, isDeleted: { $ne: true } }, { $set: { isDeleted: true, deletedAt: new Date() } }, { session });
    counters.users = userRes.modifiedCount || 0;

    const allocations = await CourseAllocation.find({
      $or: [
        { 'lectureSlot.empId': empId },
        { lectureSlots: { $elemMatch: { empId } } },
        { tutorialSlots: { $elemMatch: { empId } } },
        { practicalSlots: { $elemMatch: { empId } } },
      ],
    }).session(session);

    for (const alloc of allocations) {
      if (alloc.lectureSlot && alloc.lectureSlot.empId === empId) {
        alloc.lectureSlot = { empId: '', empName: '', designation: '', hours: 0 };
      }
      const clearSlot = (slot) => {
        if (slot.empId === empId) { slot.empId = ''; slot.empName = ''; slot.designation = ''; slot.hours = 0; }
      };
      alloc.lectureSlots.forEach(clearSlot);
      alloc.tutorialSlots.forEach(clearSlot);
      alloc.practicalSlots.forEach(clearSlot);
      await alloc.save({ session });
    }
    counters.allocations = allocations.length;

    try {
      const FacultyPreference = mongoose.model('FacultyPreference');
      if (FacultyPreference) {
        await FacultyPreference.deleteMany({ empId }, { session });
      }
    } catch (_) {}

    try {
      const FacultyCapacity = mongoose.model('FacultyCapacity');
      if (FacultyCapacity) {
        await FacultyCapacity.deleteMany({ empId }, { session });
      }
    } catch (_) {}


    await session.commitTransaction();
    session.endSession();

    logger.info('Faculty soft deleted with cascade cleanup', { empId, name: doc.name, userId: req.user.id, cleanupStats: counters });
    recordAudit({
      req,
      action: 'FACULTY_DELETE',
      resourceType: 'Faculty',
      resourceId: empId,
      summary: `Soft-deleted faculty ${doc.name} (${empId})`,
      changes: counters,
    });
    wsHandler.broadcast({
      type: 'faculty_updated',
      data: { action: 'delete', empId }
    });
    wsHandler.broadcast({ type: 'workloads_reload' });
    wsHandler.broadcast({ type: 'allocations_reload' });
    sendSuccess(res, { message: 'Faculty member deleted successfully.', cleaned: counters }, 200);
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    logger.error('Error deleting faculty', { error: err.message, empId: req.params.empId, userId: req.user.id });
    next(err);
  }
});

// POST /api/faculty/:empId/restore  (admin)
router.post('/:empId/restore', requireAuth, requireAdmin, async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const empId = String(req.params.empId || '').trim();
    const doc = await Faculty.findOneAndUpdate(
      { empId, isDeleted: true },
      { $set: { isDeleted: false, deletedAt: null } },
      { new: true, session }
    ).lean();

    if (!doc) {
      await session.abortTransaction();
      session.endSession();
      return sendNotFound(res, 'Deleted faculty member not found.');
    }

    await Workload.updateMany({ empId, isDeleted: true }, { $set: { isDeleted: false, deletedAt: null } }, { session });
    await Submission.updateMany({ empId, isDeleted: true }, { $set: { isDeleted: false, deletedAt: null } }, { session });
    await User.updateMany({ empId, isDeleted: true }, { $set: { isDeleted: false, deletedAt: null } }, { session });


    await session.commitTransaction();
    session.endSession();

    logger.info('Faculty restored', { empId, userId: req.user.id });
    wsHandler.broadcast({
      type: 'faculty_updated',
      data: { action: 'restore', empId }
    });
    wsHandler.broadcast({ type: 'workloads_reload' });
    wsHandler.broadcast({ type: 'allocations_reload' });
    sendSuccess(res, toClient(doc), 200, { message: 'Faculty member restored successfully.' });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    logger.error('Error restoring faculty', { error: err.message, empId: req.params.empId, userId: req.user.id });
    next(err);
  }
});

// POST /api/faculty/import  (admin)
router.post('/import', requireAuth, requireAdmin, async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    if (!req.body.faculty || !Array.isArray(req.body.faculty)) {
      await session.abortTransaction();
      session.endSession();
      return sendError(res, 'Invalid data. Expected an array of faculty.', 400);
    }
    if (req.body.faculty.length > 1000) {
      await session.abortTransaction();
      session.endSession();
      return sendError(res, 'Import batch exceeds maximum allowed limit of 1000 records per request.', 400);
    }

    let createdCount = 0;
    for (const item of req.body.faculty) {
      const empId = sanitizeCsvImportString(item?.empId, 40);
      const name = sanitizeCsvImportString(item?.name, 120);
      const department = sanitizeCsvImportString(item?.department || 'CSE', 60) || 'CSE';
      const designation = sanitizeCsvImportString(item?.designation, 100);
      const mobile = sanitizeCsvImportString(item?.mobile || '', 20);
      const email = sanitizeCsvImportString(item?.email || '', 120);
      if (!empId || !name || !designation) continue;

      const existing = await Faculty.findOne({ empId: String(empId).trim(), isDeleted: { $ne: true } }).session(session);
      if (existing) continue;

      const maxDoc = await Faculty.findOne().sort({ slNo: -1 }).session(session).lean();
      const slNo = await nextSequence('faculty_slno', Number(maxDoc?.slNo || 0));

      const Designation = require('../models/Designation');
      const desigDoc = await Designation.findOne({
        name: { $regex: new RegExp(`^${String(designation).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
      }).session(session).lean();
      const importCap = item.capacity !== undefined ? Number(item.capacity) : await getDefaultCapacityAsync(String(designation).trim());

      const createdDocs = await Faculty.create([{
        slNo,
        empId: String(empId).trim(),
        name: String(name).trim(),
        department: String(department || 'CSE').trim(),
        designation: String(designation).trim(),
        designationId: desigDoc ? desigDoc._id : null,
        capacity: importCap,
        mobile: String(mobile).trim(),
        email: String(email).trim(),
      }], { session });

      const normalizedEmpId = String(empId).trim();
      const existingUser = await User.findOne({ empId: normalizedEmpId }).session(session);
      const isUserAdmin = Boolean(
        existingUser?.role === 'admin' ||
        existingUser?.canAccessAdmin ||
        isBootstrapAdmin(normalizedEmpId)
      );
      const defaultPassword = String(mobile).trim() ? String(mobile).trim() : normalizedEmpId;
      const passwordHash = existingUser?.passwordHash || (await bcrypt.hash(defaultPassword, 10));

      await User.findOneAndUpdate(
        { empId: normalizedEmpId },
        {
          $set: {
            name: String(name).trim(),
            designation: String(designation).trim(),
            mobile: String(mobile).trim(),
            email: String(email).trim(),
            passwordHash,
            role: isUserAdmin ? 'admin' : 'faculty',
            canAccessAdmin: isUserAdmin,
            forcePasswordChange: existingUser ? existingUser.forcePasswordChange : true,
            isDeleted: false,
          }
        },
        { upsert: true, session }
      );
      createdCount++;
    }

    await session.commitTransaction();
    session.endSession();

    sendSuccess(res, { created: createdCount }, 201, { message: `Successfully imported ${createdCount} faculty members.` });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    logger.error('Error importing faculty', { error: err.message, userId: req.user.id });
    next(err);
  }
});

module.exports = router;

