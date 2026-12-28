/**
 * models/CourseAllocation.js
 *
 * Stores the structured L / T / P faculty assignments for each
 * Course × Year × Section combination.
 *
 * lectureSlot   — single main faculty for Lecture (auto-fetched)
 * tutorialSlots — up to 4 (index 0 = main faculty auto, 1-3 manual)
 * practicalSlots— up to 4 (index 0 = main faculty auto, 1-3 manual)
 */
'use strict';

const { mongoose } = require('../db');

const facultySlotSchema = new mongoose.Schema(
  {
    faculty:     { type: mongoose.Schema.Types.ObjectId, ref: 'Faculty' },
    empId:       { type: String, default: '' },
    empName:     { type: String, default: '' },
    designation: { type: String, default: '' },
    hours:       { type: Number, default: 0 },
  },
  { _id: false }
);

const courseAllocationSchema = new mongoose.Schema(
  {
    course:         { type: mongoose.Schema.Types.ObjectId, ref: 'Course' },
    sectionRef:     { type: mongoose.Schema.Types.ObjectId, ref: 'Section' },
    semester:       { type: String, enum: ['ODD', 'EVEN'], default: 'ODD' },
    academicYear:   { type: String, required: true},

    // Phase 1 Expansion Fields
    academicYearSemesterId: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicYearSemester', default: null },
    courseOfferingId: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', default: null },
    
    // Kept for backward compatibility during migration
    courseId:       { type: Number, required: true },
    subjectCode:    { type: String, required: true },
    subjectName:    { type: String, required: true },
    shortName:      { type: String, default: '' },
    program:        { type: String, default: '' },
    year:           { type: String, required: true },
    section:        { type: String, required: true },
    fixedL:         { type: Number, default: 0, min: 0, max: 100, validate: { validator: Number.isInteger } },
    fixedT:         { type: Number, default: 0, min: 0, max: 100, validate: { validator: Number.isInteger } },
    fixedP:         { type: Number, default: 0, min: 0, max: 100, validate: { validator: Number.isInteger } },
    C:              { type: Number, default: 0, min: 0, max: 50, validate: { validator: Number.isInteger } },

    // Lecture: array (index 0 = main faculty; mirrors lectureSlot for backward compat)
    lectureSlots:   { type: [facultySlotSchema], default: () => [] },

    // Legacy single lecture slot (kept for backward compatibility)
    lectureSlot:    { type: facultySlotSchema, default: () => ({}) },

    // Tutorial: array of up to 4 slots
    tutorialSlots:  { type: [facultySlotSchema], default: () => [] },

    // Practical: array of up to 4 slots
    practicalSlots: { type: [facultySlotSchema], default: () => [] },

    createdBy:      { type: String, default: '' },
    isDeleted:      { type: Boolean, default: false },
  },
  { timestamps: true, collection: 'allocations' }
);

// Canonicalize year and isDeleted on save/validation
courseAllocationSchema.pre('validate', function(next) {
  if (this.year) {
    const map = { '1': 'I', '2': 'II', '3': 'III', '4': 'IV', 'I': 'I', 'II': 'II', 'III': 'III', 'IV': 'IV' };
    const trimmed = String(this.year).trim();
    this.year = map[trimmed] || trimmed;
  }
  if (this.isDeleted === undefined || this.isDeleted === null) {
    this.isDeleted = false;
  }
  next();
});

courseAllocationSchema.index({ courseId: 1, year: 1, section: 1, academicYear: 1, semester: 1 }, { unique: true, partialFilterExpression: { isDeleted: false, courseId: { $type: "number" } } });
courseAllocationSchema.index({ course: 1, year: 1, section: 1, academicYear: 1, semester: 1 }, { unique: true, partialFilterExpression: { isDeleted: false, course: { $exists: true } } });
courseAllocationSchema.index({ academicYear: 1, semester: 1, isDeleted: 1, year: 1, courseId: 1, section: 1 }, { name: 'idx_alloc_period_yr_crs_sec' });
courseAllocationSchema.index({ year: 1, section: 1, academicYear: 1, semester: 1 });
courseAllocationSchema.index({ courseId: 1, year: 1, academicYear: 1, semester: 1 });
courseAllocationSchema.index({ 'lectureSlot.empId': 1 });
courseAllocationSchema.index({ 'lectureSlots.empId': 1 });
courseAllocationSchema.index({ 'tutorialSlots.empId': 1 });
courseAllocationSchema.index({ 'practicalSlots.empId': 1 });

module.exports = mongoose.model('CourseAllocation', courseAllocationSchema);
