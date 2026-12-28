'use strict';

/**
 * models/HistoricalSnapshot.js
 * Immutable period-level historical snapshot preserving faculty capacities,
 * courses, workloads, and allocations for an academic year & semester.
 */

const { mongoose } = require('../db');

const historicalSnapshotSchema = new mongoose.Schema(
  {
    academicYear:      { type: String, required: true, trim: true },
    semester:          { type: String, enum: ['ODD', 'EVEN'], required: true },
    label:             { type: String, default: '' },
    createdBy:         { type: String, default: 'Admin' },
    checksum:          { type: String, default: '' },
    stats:             { type: mongoose.Schema.Types.Mixed, default: {} },
    courses:           { type: [mongoose.Schema.Types.Mixed], default: [] },
    facultyCapacities: { type: [mongoose.Schema.Types.Mixed], default: [] },
    workloads:         { type: [mongoose.Schema.Types.Mixed], default: [] },
    allocations:       { type: [mongoose.Schema.Types.Mixed], default: [] },
    createdAt:         { type: Date, default: Date.now, immutable: true },
  },
  {
    collection: 'historical_snapshots',
    timestamps: false,
    versionKey: false,
  }
);

historicalSnapshotSchema.index({ academicYear: 1, semester: 1, createdAt: -1 }, { name: 'idx_snapshot_period' });

module.exports = mongoose.model('HistoricalSnapshot', historicalSnapshotSchema);
