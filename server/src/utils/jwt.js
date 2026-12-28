/**
 * utils/jwt.js — sign & verify JSON Web Tokens
 *
 * Enforces algorithm allowlist (HS256), issuer, audience, expiration,
 * and unique jti session identifiers against JWT manipulation & session fixation.
 */

'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

// Validate JWT secret is configured (required for production)
const validateJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('❌  JWT_SECRET is not configured in .env');
    throw new Error('JWT_SECRET environment variable is required');
  }
  if (secret.length < 32) {
    console.warn('⚠️  JWT_SECRET is less than 32 characters - not recommended for production');
  }
  return secret;
};

const SECRET = validateJwtSecret();
const EXPIRES = process.env.JWT_EXPIRES_IN || '8h';
const ISSUER = process.env.JWT_ISSUER || 'fwlm-api';
const AUDIENCE = process.env.JWT_AUDIENCE || 'fwlm-client';

/**
 * Create a signed JWT for a user with issuer, audience, and unique jti.
 * @param {{ id: string, role: 'admin'|'faculty', name?: string }} payload
 * @returns {string} signed token
 */
const signToken = (payload) =>
  jwt.sign(payload, SECRET, {
    algorithm: 'HS256',
    expiresIn: EXPIRES,
    issuer: ISSUER,
    audience: AUDIENCE,
    jwtid: crypto.randomUUID(),
  });

/**
 * Verify and decode a JWT with strict algorithm, issuer, and audience checks.
 * @param {string} token
 * @returns {object} decoded payload
 * @throws {JsonWebTokenError} if invalid
 */
const verifyToken = (token) =>
  jwt.verify(token, SECRET, {
    algorithms: ['HS256'],
    issuer: ISSUER,
    audience: AUDIENCE,
  });

module.exports = {
  signToken,
  verifyToken,
  JWT_ISSUER: ISSUER,
  JWT_AUDIENCE: AUDIENCE,
};
