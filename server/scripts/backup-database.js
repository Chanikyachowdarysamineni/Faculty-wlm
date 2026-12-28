'use strict';

/**
 * scripts/backup-database.js
 * Read-only backup exporter for FWMS collections with SHA-256 checksum & optional local retention pruning.
 * Never modifies or deletes any records in MongoDB.
 * Usage: npm run backup
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { connect, mongoose } = require('../src/db');
const { encryptBackupPayload, validateSafePath } = require('../src/utils/securityUtils');

const AcademicYear = require('../src/models/AcademicYear');
const AcademicYearSemester = require('../src/models/AcademicYearSemester');
const Faculty = require('../src/models/Faculty');
const Course = require('../src/models/Course');
const Workload = require('../src/models/Workload');
const CourseAllocation = require('../src/models/CourseAllocation');
const FacultyCapacity = require('../src/models/FacultyCapacity');
const Submission = require('../src/models/Submission');
const Designation = require('../src/models/Designation');
const Setting = require('../src/models/Setting');
const SystemConfig = require('../src/models/SystemConfig');
const AuditLog = require('../src/models/AuditLog');
const HistoricalSnapshot = require('../src/models/HistoricalSnapshot');

const BACKUP_DIR = path.join(__dirname, '..', 'backups');
const MAX_LOCAL_BACKUPS = Number(process.env.BACKUP_RETENTION_COUNT || 14);

const computeChecksum = (obj) =>
  crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');

(async () => {
  try {
    await connect();
    fs.mkdirSync(BACKUP_DIR, { recursive: true });

    const [
      academicYears,
      semesters,
      faculty,
      courses,
      workloads,
      allocations,
      capacities,
      submissions,
      designations,
      settings,
      systemConfig,
      auditLogs,
      historicalSnapshots,
    ] = await Promise.all([
      AcademicYear.find().lean(),
      AcademicYearSemester.find().lean(),
      Faculty.find().lean(),
      Course.find().lean(),
      Workload.find().lean(),
      CourseAllocation.find().lean(),
      FacultyCapacity.find().lean(),
      Submission.find().lean(),
      Designation.find().lean(),
      Setting.find().lean(),
      SystemConfig.find().lean(),
      AuditLog.find().sort({ createdAt: -1 }).limit(5000).lean(),
      HistoricalSnapshot.find().select('-courses -facultyCapacities -workloads -allocations').lean(),
    ]);

    const collections = {
      academicYears,
      semesters,
      faculty,
      courses,
      workloads,
      allocations,
      capacities,
      submissions,
      designations,
      settings,
      systemConfig,
      auditLogs,
      historicalSnapshots,
    };

    const payload = {
      schemaVersion: '1.0',
      generatedAt: new Date().toISOString(),
      counts: Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length])),
      checksum: computeChecksum(collections),
      collections,
    };

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const encKey = process.env.BACKUP_ENCRYPTION_KEY;
    const plainJson = JSON.stringify(payload, null, 2);
    const useEncryption = Boolean(encKey && encKey.length >= 16);
    const fileName = useEncryption ? `fwms-backup-${stamp}.enc.json` : `fwms-backup-${stamp}.json`;
    const outFile = validateSafePath(BACKUP_DIR, fileName);
    const fileContents = useEncryption
      ? JSON.stringify(encryptBackupPayload(plainJson, encKey), null, 2)
      : plainJson;
    fs.writeFileSync(outFile, fileContents, 'utf8');

    // Prune older local backup files beyond retention limit
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.startsWith('fwms-backup-') && f.endsWith('.json'))
      .sort()
      .reverse();

    for (const stale of files.slice(MAX_LOCAL_BACKUPS)) {
      fs.unlinkSync(validateSafePath(BACKUP_DIR, stale));
    }

    await mongoose.disconnect();
    console.log(`✅ Backup saved (${useEncryption ? 'AES-256-GCM encrypted' : 'plain JSON'}): ${outFile}`);
    console.log(`   SHA-256: ${payload.checksum}`);
    console.log('   Counts:', JSON.stringify(payload.counts));
    process.exit(0);
  } catch (err) {
    console.error('❌ Backup failed:', err);
    process.exit(1);
  }
})();
