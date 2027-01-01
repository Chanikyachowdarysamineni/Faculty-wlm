'use strict';

const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    empId:         { type: String, unique: true, required: true, trim: true },
    name:          { type: String, default: '' },
    designation:   { type: String, default: '' },
    mobile:        { type: String, default: '' },
    email:         { type: String, default: '' },
    passwordHash:  { type: String, required: true },
    role:          { type: String, default: 'faculty' }, // Now references dynamic Role name
    forcePasswordChange: { type: Boolean, default: true },
    // B-8 FIX: Increments on password change to invalidate older tokens
    tokenVersion: { type: Number, default: 0 },
    // true only for the one faculty who can also access the admin dashboard
    canAccessAdmin: { type: Boolean, default: false },
    // Granular RBAC & CHANI AI Agent scoping controls (enforced server-side only)
    permissions:        { type: [String], default: [] },
    chaniEnabled:       { type: Boolean, default: true },
    allowedDepartments: { type: [String], default: [] },
    allowedPrograms:    { type: [String], default: [] },
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    // Login tracking for audit logs (multi-session support enabled)
    lastLoginIp: { type: String, default: null },
    lastLoginAt: { type: Date, default: null },
    passwordChangedAt: { type: Date, default: null },
    joiningDate: { type: Date, default: null },
    relievingDate: { type: Date, default: null },
    isDeleted:     { type: Boolean, default: false },
    deletedAt:     { type: Date, default: null },
  },
  { timestamps: true, collection: 'users' }
);

// Indexes for performance
userSchema.index({ role: 1 });
userSchema.index({ email: 1 });
userSchema.index({ mobile: 1 });

module.exports = mongoose.model('User', userSchema);
