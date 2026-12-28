'use strict';

/**
 * scripts/verify-backup-restore.js
 * Non-destructive backup restoration & referential-integrity tester.
 * Verifies SHA-256 checksum, schema completeness, and relational links inside a backup JSON file
 * without writing to or modifying MongoDB.
 * Usage: npm run backup:verify [-- --file=path/to/backup.json]
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { decryptBackupPayload, validateSafePath } = require('../src/utils/securityUtils');

const computeChecksum = (obj) =>
  crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');

const verifyBackupPayload = (payload) => {
  const errors = [];
  const warnings = [];

  if (!payload || typeof payload !== 'object') {
    return { ok: false, errors: ['Backup payload is not a valid JSON object.'], warnings, stats: {} };
  }

  if (!payload.collections || typeof payload.collections !== 'object') {
    return { ok: false, errors: ['Missing "collections" object in backup payload.'], warnings, stats: {} };
  }

  // 1. Verify SHA-256 checksum
  const expectedChecksum = computeChecksum(payload.collections);
  if (payload.checksum && payload.checksum !== expectedChecksum) {
    errors.push(`Checksum mismatch: expected ${expectedChecksum}, got ${payload.checksum}`);
  }

  const requiredCollections = ['academicYears', 'semesters', 'faculty', 'courses', 'workloads', 'allocations'];
  for (const col of requiredCollections) {
    if (!Array.isArray(payload.collections[col])) {
      errors.push(`Collection "${col}" is missing or not an array.`);
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings, stats: payload.counts || {} };
  }

  const {
    academicYears = [],
    semesters = [],
    faculty = [],
    courses = [],
    workloads = [],
    allocations = [],
  } = payload.collections;

  // 2. Dry-run referential integrity validation in memory
  const yearIds = new Set(academicYears.map((y) => String(y._id)));
  const facultyIds = new Set(faculty.map((f) => String(f.empId || '').trim()));
  const courseIds = new Set(courses.map((c) => Number(c.courseId)));

  for (const s of semesters) {
    if (s.academicYearId && !yearIds.has(String(s.academicYearId))) {
      warnings.push(`Orphan semester ${s.semesterType} referencing unknown academicYearId ${s.academicYearId}`);
    }
  }

  let activeWorkloadCount = 0;
  for (const w of workloads) {
    if (w.isDeleted) continue;
    activeWorkloadCount += 1;
    if (w.empId && !facultyIds.has(String(w.empId).trim())) {
      warnings.push(`Active workload ${w._id || ''} references missing faculty empId ${w.empId}`);
    }
    if (Number(w.courseId) > 0 && !courseIds.has(Number(w.courseId))) {
      warnings.push(`Active workload ${w._id || ''} references missing courseId ${w.courseId}`);
    }
  }

  let activeAllocCount = 0;
  for (const a of allocations) {
    if (a.isDeleted) continue;
    activeAllocCount += 1;
    if (Number(a.courseId) > 0 && !courseIds.has(Number(a.courseId))) {
      warnings.push(`Active allocation ${a._id || ''} references missing courseId ${a.courseId}`);
    }
  }

  return {
    ok: errors.length === 0,
    checksumVerified: payload.checksum === expectedChecksum,
    errors,
    warnings,
    stats: {
      academicYears: academicYears.length,
      semesters: semesters.length,
      faculty: faculty.length,
      courses: courses.length,
      activeWorkloads: activeWorkloadCount,
      activeAllocations: activeAllocCount,
    },
  };
};

if (require.main === module) {
  const fileArg = process.argv.find((a) => a.startsWith('--file='));
  let targetFile = fileArg ? fileArg.slice('--file='.length) : null;

  if (!targetFile) {
    const backupDir = path.join(__dirname, '..', 'backups');
    if (!fs.existsSync(backupDir)) {
      console.error('❌ No backups directory found. Run "npm run backup" first or pass --file=<path>.');
      process.exit(1);
    }
    const latest = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith('fwms-backup-') && f.endsWith('.json'))
      .sort()
      .reverse()[0];
    if (!latest) {
      console.error('❌ No backup JSON files found in backups/.');
      process.exit(1);
    }
    targetFile = path.join(backupDir, latest);
  }

  const raw = fs.readFileSync(validateSafePath(process.cwd(), path.relative(process.cwd(), targetFile)), 'utf8');
  let parsed = JSON.parse(raw);
  if (parsed && parsed.encrypted) {
    const secret = process.env.BACKUP_ENCRYPTION_KEY;
    parsed = decryptBackupPayload(parsed, secret);
  }
  const report = verifyBackupPayload(parsed);

  console.log('Backup Verification Report:', JSON.stringify({ file: targetFile, ...report }, null, 2));
  process.exit(report.ok ? 0 : 1);
}

module.exports = { verifyBackupPayload, computeChecksum };
