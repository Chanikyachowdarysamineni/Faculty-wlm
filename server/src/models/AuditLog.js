'use strict';

/**
 * models/AuditLog.js
 * Immutable append-only audit trail for security & academic data accountability.
 */

const { mongoose } = require('../db');

const auditLogSchema = new mongoose.Schema(
  {
    actorEmpId:   { type: String, required: true, trim: true },
    actorName:    { type: String, default: '' },
    actorRole:    { type: String, default: '' },
    action:       { type: String, required: true, trim: true },
    resourceType: { type: String, required: true, trim: true },
    resourceId:   { type: String, default: '' },
    academicYear: { type: String, default: '' },
    semester:     { type: String, default: '' },
    summary:      { type: String, default: '' },
    changes:      { type: mongoose.Schema.Types.Mixed, default: null },
    ip:           { type: String, default: '' },
    correlationId:{ type: String, default: '' },
    createdAt:    { type: Date, default: Date.now, immutable: true },
  },
  {
    collection: 'audit_logs',
    timestamps: false,
    versionKey: false,
  }
);

auditLogSchema.index({ resourceType: 1, resourceId: 1, createdAt: -1 }, { name: 'idx_audit_resource' });
auditLogSchema.index({ actorEmpId: 1, createdAt: -1 }, { name: 'idx_audit_actor' });
auditLogSchema.index({ academicYear: 1, semester: 1, createdAt: -1 }, { name: 'idx_audit_period' });
auditLogSchema.index({ action: 1, createdAt: -1 }, { name: 'idx_audit_action' });

module.exports = mongoose.model('AuditLog', auditLogSchema);
