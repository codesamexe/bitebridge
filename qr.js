'use strict';

const crypto = require('node:crypto');

/**
 * Generates a 6-digit numeric OTP verification code.
 */
function generateOtp() {
  return String(crypto.randomInt(100000, 999999));
}

/**
 * Generates a deterministic SVG verification badge / visual QR-style matrix
 * encoding the transaction payload so providers/collectors can scan or verify visually.
 */
function buildVerificationToken(type, id, code) {
  return `BITEBRIDGE:${type.toUpperCase()}:${id}:${code}`;
}

module.exports = {
  generateOtp,
  buildVerificationToken
};
