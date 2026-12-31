'use strict';

const { mongoose } = require('../db');

const designationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    category: {
      type: String,
      enum: ['FACULTY', 'TA_INSTRUCTOR', null],
      default: null,
    },
    allowMainFaculty: {
      type: Boolean,
      default: null,
    },
    order: { type: Number, default: 0 },
    isEnabled: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'designations' }
);

module.exports = mongoose.model('Designation', designationSchema);
