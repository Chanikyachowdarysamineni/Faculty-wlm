/**
 * models/Course.js
 */
'use strict';

const { mongoose } = require('../db');

const courseSchema = new mongoose.Schema(
  {
    courseId:    { type: Number, required: true, unique: true },   // matches client id
    program:     { type: String, required: true },
    courseType:  { type: String, required: true },
    year:        { type: String, default: '' },
    subjectCode: { type: String, required: true },
    subjectName: { type: String, required: true },
    shortName:   { type: String, required: true },

    L:             { type: Number, default: 0, min: 0, max: 100, validate: { validator: Number.isInteger } },
    T:             { type: Number, default: 0, min: 0, max: 100, validate: { validator: Number.isInteger } },
    P:             { type: Number, default: 0, min: 0, max: 100, validate: { validator: Number.isInteger } },
    C:             { type: Number, default: 0, min: 0, max: 50, validate: { validator: Number.isInteger } },
    mainFacultyId: { type: String, default: '' },
    isDeleted:     { type: Boolean, default: false },
    allowedSections: { type: [String], default: [] },
    semester:      { type: String, enum: ['ODD', 'EVEN'], default: 'ODD' },
    academicYear:  { type: String, required: true},
  },
  { timestamps: true, collection: 'courses' }
);

courseSchema.pre('save', function (next) {
  if (this.subjectCode) {
    this.subjectCode = this.subjectCode.toUpperCase().trim();
  }
  next();
});

// Identical courses are allowed, so no unique index on subjectCode/courseType is needed

// Cascade soft-delete to allocations if course is soft-deleted
courseSchema.pre('findOneAndUpdate', async function(next) {
  const update = this.getUpdate();
  if (update && update.$set && update.$set.isDeleted === true) {
    const opts = this.getOptions() || {};
    if (opts.skipAllocationSync) return next();
    const session = opts.session || null;
    const findQuery = this.model.findOne(this.getQuery());
    if (session) findQuery.session(session);
    const docToUpdate = await findQuery;
    if (docToUpdate) {
      await mongoose.model('CourseAllocation').updateMany(
        { course: docToUpdate._id },
        { $set: { isDeleted: true } },
        session ? { session } : {}
      );
    }
  }
  next();
});

courseSchema.index({ academicYear: 1, semester: 1, isDeleted: 1, program: 1, year: 1, courseId: 1 }, { name: 'idx_course_period_prog_yr' });

module.exports = mongoose.model('Course', courseSchema);
