'use strict';

/**
 * scripts/create_indexes.js
 * Synchronizes Mongoose schema indexes across all core FWMS collections on MongoDB Atlas.
 * Usage: npm run create-indexes (inside server/)
 */

const { connect, mongoose } = require('../db');

const Workload = require('../models/Workload');
const CourseAllocation = require('../models/CourseAllocation');
const FacultyCapacity = require('../models/FacultyCapacity');
const Course = require('../models/Course');
const Faculty = require('../models/Faculty');
const Submission = require('../models/Submission');
const CourseWorkloadPlan = require('../models/CourseWorkloadPlan');
const Designation = require('../models/Designation');
const Setting = require('../models/Setting');
const AcademicYear = require('../models/AcademicYear');
const AcademicYearSemester = require('../models/AcademicYearSemester');
const AuditLog = require('../models/AuditLog');
const HistoricalSnapshot = require('../models/HistoricalSnapshot');

const MODELS = [
  Workload,
  CourseAllocation,
  FacultyCapacity,
  Course,
  Faculty,
  Submission,
  CourseWorkloadPlan,
  Designation,
  Setting,
  AcademicYear,
  AcademicYearSemester,
  AuditLog,
  HistoricalSnapshot,
];

(async () => {
  try {
    await connect();
    for (const model of MODELS) {
      try {
        await model.createIndexes();
        console.log(`✅ Indexes synced for ${model.modelName}`);
      } catch (err) {
        console.warn(`⚠️ Index sync warning for ${model.modelName}: ${err.message}`);
      }
    }
    await mongoose.disconnect();
    console.log('Done.');
    process.exit(0);
  } catch (err) {
    console.error('❌ Failed to sync indexes:', err);
    process.exit(1);
  }
})();
