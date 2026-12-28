'use strict';

/**
 * utils/securityUtils.js
 * Shared security primitives for input sanitization, CSV/Excel formula injection
 * defense, SSRF prevention, path traversal guards, backup encryption, and PII masking.
 */

const crypto = require('crypto');
const path = require('path');

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Neutralize CSV / Excel spreadsheet formula injection (CWE-1236).
 * Numeric values pass through unchanged so spreadsheets preserve number formatting.
 */
const sanitizeSpreadsheetCell = (val) => {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  const str = String(val);
  if (FORMULA_PREFIX_RE.test(str)) {
    return `'${str}`;
  }
  return str;
};

/**
 * Sanitize cell for string-only contexts (e.g., CSV string generation or untrusted imports).
 */
const sanitizeCsvImportString = (val, maxLen = 500) => {
  if (val === null || val === undefined) return '';
  let str = String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (FORMULA_PREFIX_RE.test(str)) {
    str = str.replace(/^[=+\-@\t\r]+/, '').trim();
  }
  if (str.length > maxLen) {
    str = str.slice(0, maxLen);
  }
  return str;
};

/**
 * Recursively remove prototype-pollution keys and MongoDB $-prefixed operators
 * from incoming JSON payloads.
 */
const stripPrototypePollution = (input, depth = 0) => {
  if (input === null || input === undefined || depth > 12) return input;
  if (Array.isArray(input)) {
    return input.map((item) => stripPrototypePollution(item, depth + 1));
  }
  if (typeof input === 'object') {
    const clean = Object.create(null);
    for (const key of Object.keys(input)) {
      if (DANGEROUS_KEYS.has(key) || key.startsWith('$')) continue;
      clean[key] = stripPrototypePollution(input[key], depth + 1);
    }
    return { ...clean };
  }
  return input;
};

/**
 * Resolve a target file path safely within an allowed base directory (prevents CWE-22).
 */
const validateSafePath = (baseDir, targetPath) => {
  if (!baseDir || !targetPath || String(targetPath).includes('\0')) {
    throw new Error('Invalid file path.');
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Path traversal attempt blocked.');
  }
  return resolvedTarget;
};

/**
 * Validate outbound HTTP(S) URLs against SSRF (blocks loopback, link-local IMDS, RFC1918, local hostnames).
 */
const isSafeOutboundUrl = (rawUrl, { allowHttp = false } = {}) => {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'https:' && !(allowHttp && protocol === 'http:')) return false;
    if (parsed.username || parsed.password) return false;

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '0.0.0.0' ||
      host === '::' ||
      host === '::1'
    ) {
      return false;
    }

    // Block private IPv4 ranges & metadata IPs (127.0.0.0/8, 10.0.0.0/8, 172.16-31.x, 192.168.x, 169.254.x)
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      const parts = host.split('.').map(Number);
      if (parts.some((n) => n < 0 || n > 255)) return false;
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
    }

    // Block IPv6 unique-local / link-local
    if (/^(fc|fd|fe80)/i.test(host)) return false;

    return true;
  } catch {
    return false;
  }
};

/**
 * Validate profilePicture input so only safe relative assets, safe HTTPS image URLs,
 * or bounded raster data-URIs (no SVG/HTML/JS injection) are accepted.
 */
const isSafeProfilePicture = (val) => {
  if (val === null || val === undefined) return true;
  const trimmed = String(val).trim();
  if (!trimmed) return true;
  if (trimmed.length > 750_000) return false;
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//') && !trimmed.includes('..');
  }
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  return isSafeOutboundUrl(trimmed, { allowHttp: false });
};

/**
 * Zero-dependency cookie header parser.
 */
const parseCookies = (cookieHeader = '') => {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    if (!key || DANGEROUS_KEYS.has(key)) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
};

/**
 * Redact personal contact PII for faculty members viewing colleague rows.
 * Admins and the faculty owner retain full visibility.
 */
const redactFacultyPiiForViewer = (clientDoc, viewer) => {
  if (!clientDoc || !viewer) return clientDoc;
  const isAdmin = String(viewer.role || '').toLowerCase() === 'admin' || viewer.canAccessAdmin === true;
  const isSelf = String(viewer.id || viewer.empId || '').trim() === String(clientDoc.empId || '').trim();
  if (isAdmin || isSelf) return clientDoc;

  return {
    ...clientDoc,
    email: '',
    mobile: '',
    address: '',
    dob: null,
  };
};

/**
 * Derive a 32-byte AES-256 key from a passphrase/key string.
 */
const deriveBackupKey = (secret, salt) =>
  crypto.scryptSync(String(secret), salt, 32);

/**
 * Encrypt a JSON backup payload string with AES-256-GCM authenticated encryption.
 */
const encryptBackupPayload = (plainJsonString, secret) => {
  if (!secret || String(secret).trim().length < 16) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be at least 16 characters.');
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveBackupKey(secret, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(plainJsonString), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  const plaintextHash = crypto.createHash('sha256').update(String(plainJsonString), 'utf8').digest('hex');

  return {
    encrypted: true,
    algorithm: 'aes-256-gcm',
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    plaintextSha256: plaintextHash,
    ciphertext: ciphertext.toString('base64'),
  };
};

/**
 * Decrypt an AES-256-GCM encrypted backup envelope and verify SHA-256 integrity.
 */
const decryptBackupPayload = (envelope, secret) => {
  if (!envelope || !envelope.encrypted || envelope.algorithm !== 'aes-256-gcm') {
    throw new Error('Unsupported or unencrypted backup envelope.');
  }
  if (!secret) {
    throw new Error('BACKUP_ENCRYPTION_KEY is required to decrypt this backup.');
  }
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const key = deriveBackupKey(secret, salt);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const plainBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const plainText = plainBuf.toString('utf8');

  if (envelope.plaintextSha256) {
    const actualHash = crypto.createHash('sha256').update(plainText, 'utf8').digest('hex');
    if (actualHash !== envelope.plaintextSha256) {
      throw new Error('Decrypted payload failed SHA-256 integrity check.');
    }
  }
  return JSON.parse(plainText);
};

module.exports = {
  sanitizeSpreadsheetCell,
  sanitizeCsvImportString,
  stripPrototypePollution,
  validateSafePath,
  isSafeOutboundUrl,
  isSafeProfilePicture,
  parseCookies,
  redactFacultyPiiForViewer,
  encryptBackupPayload,
  decryptBackupPayload,
};
