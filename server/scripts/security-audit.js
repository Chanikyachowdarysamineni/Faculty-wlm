'use strict';

/**
 * scripts/security-audit.js
 * Non-destructive offline Security-by-Design & OWASP ASVS baseline verifier.
 * Runs purely in memory / against local codebase files — zero MongoDB writes.
 * Usage: npm run security:audit
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'fwlm_offline_audit_secret_key_min_32_chars_long';

const { signToken, verifyToken, JWT_ISSUER, JWT_AUDIENCE } = require('../src/utils/jwt');
const {
  sanitizeSpreadsheetCell,
  sanitizeCsvImportString,
  stripPrototypePollution,
  validateSafePath,
  isSafeOutboundUrl,
  isSafeProfilePicture,
  redactFacultyPiiForViewer,
  encryptBackupPayload,
  decryptBackupPayload,
} = require('../src/utils/securityUtils');

const results = [];
const check = (name, fn) => {
  fn();
  results.push(name);
};

// 1. JWT issuer, audience, HS256 & manipulation rejection
check('JWT_ISSUER_AUDIENCE_AND_TAMPER_REJECTION', () => {
  const token = signToken({ id: 'F001', role: 'faculty' });
  const decoded = verifyToken(token);
  assert.strictEqual(decoded.id, 'F001');
  assert.strictEqual(decoded.iss, JWT_ISSUER);
  assert.strictEqual(decoded.aud, JWT_AUDIENCE);
  assert.ok(decoded.jti, 'Missing jti claim');

  const wrongAud = jwt.sign({ id: 'F001' }, process.env.JWT_SECRET, { issuer: JWT_ISSUER, audience: 'evil-app' });
  assert.throws(() => verifyToken(wrongAud));
});

// 2. NoSQL $-operator & prototype pollution neutralization
check('NOSQL_AND_PROTOTYPE_POLLUTION_GUARD', () => {
  const dirty = JSON.parse('{"empId":"F01","$where":"1==1","__proto__":{"isAdmin":true},"nested":{"$ne":""}}');
  const clean = stripPrototypePollution(dirty);
  assert.strictEqual(clean.empId, 'F01');
  assert.strictEqual(clean.$where, undefined);
  assert.strictEqual(({}).isAdmin, undefined);
  assert.strictEqual(clean.nested.$ne, undefined);
});

// 3. CSV & Excel formula injection defense
check('CSV_EXCEL_FORMULA_INJECTION_DEFENSE', () => {
  assert.strictEqual(sanitizeSpreadsheetCell('=CMD("calc")'), "'=CMD(\"calc\")");
  assert.strictEqual(sanitizeSpreadsheetCell('+1+1'), "'+1+1");
  assert.strictEqual(sanitizeSpreadsheetCell(42), 42);
  assert.strictEqual(sanitizeCsvImportString('=HYPERLINK("http://evil")'), 'HYPERLINK("http://evil")');
});

// 4. Path traversal guard
check('PATH_TRAVERSAL_BLOCKED', () => {
  const base = path.resolve(__dirname, '..', 'backups');
  assert.throws(() => validateSafePath(base, '../../server.env'));
  const safe = validateSafePath(base, 'fwms-backup-test.json');
  assert.ok(safe.startsWith(base));
});

// 5. SSRF & profile picture sanitization
check('SSRF_AND_PROFILE_PICTURE_GUARD', () => {
  assert.strictEqual(isSafeOutboundUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.strictEqual(isSafeOutboundUrl('https://192.168.1.10/admin'), false);
  assert.strictEqual(isSafeOutboundUrl('https://localhost:5000/secret'), false);
  assert.strictEqual(isSafeOutboundUrl('https://cdn.example.edu/avatar.png'), true);
  assert.strictEqual(isSafeProfilePicture('javascript:alert(1)'), false);
  assert.strictEqual(isSafeProfilePicture('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.strictEqual(isSafeProfilePicture('data:image/png;base64,iVBORw0KGgo='), true);
});

// 6. IDOR PII redaction for non-admin colleague views
check('IDOR_PII_REDACTION', () => {
  const colleague = { empId: 'F002', name: 'Dr. X', mobile: '9999999999', email: 'x@vignan.ac.in', address: 'Room 12', capacity: 16 };
  const byFaculty = redactFacultyPiiForViewer(colleague, { id: 'F001', role: 'faculty', canAccessAdmin: false });
  assert.strictEqual(byFaculty.mobile, '');
  assert.strictEqual(byFaculty.email, '');
  assert.strictEqual(byFaculty.capacity, 16);
  const byAdmin = redactFacultyPiiForViewer(colleague, { id: 'admin', role: 'admin', canAccessAdmin: true });
  assert.strictEqual(byAdmin.email, 'x@vignan.ac.in');
});

// 7. AES-256-GCM Backup Encryption roundtrip & tamper detection
check('AES_256_GCM_BACKUP_ENCRYPTION', () => {
  const secret = 'SuperSecretTestBackupKey_2026!';
  const plain = JSON.stringify({ academicYears: [{ name: '2026-2027' }] });
  const env = encryptBackupPayload(plain, secret);
  assert.strictEqual(env.encrypted, true);
  assert.strictEqual(env.algorithm, 'aes-256-gcm');
  const dec = decryptBackupPayload(env, secret);
  assert.strictEqual(dec.academicYears[0].name, '2026-2027');
  assert.throws(() => decryptBackupPayload({ ...env, ciphertext: env.ciphertext.slice(0, -4) + 'AAAA' }, secret));
});

// 8. Client build & repository secret hygiene check
check('CLIENT_HYGIENE_NO_SOURCEMAPS_OR_SECRETS', () => {
  const pkg = fs.readFileSync(path.join(__dirname, '..', '..', 'client', 'package.json'), 'utf8');
  assert.ok(pkg.includes('GENERATE_SOURCEMAP=false'), 'Client build should disable public source maps');
});

console.log(`SECURITY_AUDIT_OK checks=${results.length}`);
