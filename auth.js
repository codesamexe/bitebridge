'use strict';

const crypto = require('node:crypto');
const config = require('../config');

const COOKIE_NAME = 'bb_session';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashToken(rawToken) {
  return crypto.createHmac('sha256', config.SESSION_SECRET).update(rawToken).digest('hex');
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function createSession(db, userId) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  const expiresAt = now + config.SESSION_TTL_MS;
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expiresAt, now);
  return { rawToken, expiresAt };
}

function deleteSession(db, rawToken) {
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken);
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
}

function extractToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req);
  return cookies[COOKIE_NAME] || null;
}

function sanitizeUser(row) {
  if (!row) return null;
  let prefs = [];
  try {
    prefs = JSON.parse(row.dietary_preferences || '[]');
  } catch {
    prefs = [];
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || '',
    role: row.role,
    organization_name: row.organization_name || '',
    address: row.address || '',
    lat: row.lat,
    lng: row.lng,
    dietary_preferences: Array.isArray(prefs) ? prefs : [],
    is_verified: Boolean(row.is_verified),
    is_active: Boolean(row.is_active),
    is_demo: Boolean(row.is_demo),
    created_at: row.created_at
  };
}

function resolveUser(db, req) {
  const rawToken = extractToken(req);
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  const row = db.prepare(`
    SELECT u.*
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1
  `).get(tokenHash, now);
  return row ? sanitizeUser(row) : null;
}

function setSessionCookie(res, rawToken, maxAgeMs = config.SESSION_TTL_MS) {
  const maxAgeSec = Math.floor(maxAgeMs / 1000);
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(rawToken)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`
  );
}

function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
  );
}

function requireAuth(user) {
  if (!user) {
    const err = new Error('Authentication required. Please sign in.');
    err.status = 401;
    throw err;
  }
  return user;
}

function requireRole(user, allowedRoles) {
  requireAuth(user);
  if (!allowedRoles.includes(user.role)) {
    const err = new Error(`Access denied. Required role: ${allowedRoles.join(' or ')}.`);
    err.status = 403;
    throw err;
  }
  return user;
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  createSession,
  deleteSession,
  extractToken,
  sanitizeUser,
  resolveUser,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  requireRole
};
