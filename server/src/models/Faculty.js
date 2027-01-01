/**
 * models/Faculty.js
 */
'use strict';

const { mongoose } = require('../db');

const facultySchema = new mongoose.Schema(
  {
    slNo:        { type: Number },
    empId:       { type: String, required: true, trim: true },
    name:        { type: String, required: true, trim: true },
    department:  { type: String, default: 'CSE' },
    cluster:     { type: String, default: '' },
    designation: { type: String, required: true, trim: true },
    designationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Designation', default: null },
    mobile:      { type: String, default: '' },
    email:       { type: String, default: '' },
    passwordHash:{ type: String, default: null },
    capacity: { 
      type: Number, 
      default: function() {
        const { getDefaultCapacity } = require('../utils/designationUtils');
        return getDefaultCapacity(this?.designation || '');
      },
      min: [1, 'Capacity must be at least 1'], 
      max: [60, 'Capacity cannot exceed 60'],
      validate: {
        validator: Number.isInteger,
        message: '{VALUE} is not an integer value'
      }
    },
    allocated: { type: Number, default: 0 },
    remaining: { 
      type: Number, 
      default: function() {
        return this?.capacity || 18;
      }
    },
    workloadPercentage: { type: Number, default: 0 },
    status: { type: String, default: 'Available' },
    isDeleted: { type: Boolean, default: false },
    joiningDate: { type: Date, default: null },
    relievingDate: { type: Date, default: null },
  },
  { timestamps: true, collection: 'faculty' }
);

// Indexes for efficient filtering and sorting
facultySchema.index({ empId: 1 }, { unique: true, partialFilterExpression: { isDeleted: false }, name: 'uniq_active_faculty_empId' });
facultySchema.index({ isDeleted: 1, slNo: 1, empId: 1 }, { name: 'idx_faculty_active_order' });
facultySchema.index({ department: 1 });
facultySchema.index({ designation: 1 });
facultySchema.index({ designationId: 1 });
facultySchema.index({ status: 1 });
facultySchema.index({ name: 1 });

// Clear faculty from allocations when soft-deleted
facultySchema.pre('findOneAndUpdate', async function(next) {
  const update = this.getUpdate();
  if (update && update.$set && update.$set.isDeleted === true) {
    const opts = this.getOptions() || {};
    if (opts.skipAllocationSync) return next();
    const session = opts.session || null;
    const findQuery = this.model.findOne(this.getQuery());
    if (session) findQuery.session(session);
    const docToUpdate = await findQuery;
    if (docToUpdate) {
      // Find all allocations that have this faculty and clear the slots
      const empId = docToUpdate.empId;
      const Allocation = mongoose.model('CourseAllocation');
      const allocQuery = Allocation.find({
        isDeleted: { $ne: true },
        $or: [
          { 'lectureSlot.empId': empId },
          { 'lectureSlots.empId': empId },
          { 'tutorialSlots.empId': empId },
          { 'practicalSlots.empId': empId }
        ]
      });
      if (session) allocQuery.session(session);
      const activeAllocs = await allocQuery;

      for (const a of activeAllocs) {
        let modified = false;
        if (a.lectureSlot && a.lectureSlot.empId === empId) {
          a.lectureSlot.empId = '';
          a.lectureSlot.empName = '';
          a.lectureSlot.faculty = null;
          a.lectureSlot.hours = 0;
          modified = true;
        }
        ['lectureSlots', 'tutorialSlots', 'practicalSlots'].forEach(slotType => {
          if (Array.isArray(a[slotType])) {
            a[slotType].forEach(slot => {
              if (slot && slot.empId === empId) {
                slot.empId = '';
                slot.empName = '';
                slot.faculty = null;
                slot.hours = 0;
                modified = true;
              }
            });
          }
        });
        if (modified) {
          await a.save(session ? { session } : {});
        }
      }
    }
  }
  next();
});

module.exports = mongoose.model('Faculty', facultySchema);
