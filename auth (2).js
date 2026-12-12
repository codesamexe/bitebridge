'use strict';

const crypto = require('node:crypto');
const config = require('../config');
const {
  hashPassword,
  verifyPassword,
  createSession,
  deleteSession,
  extractToken,
  sanitizeUser,
  setSessionCookie,
  clearSessionCookie,
  requireAuth
} = require('../middleware/auth');
const { HttpError, readJsonBody, sendJson } = require('../middleware/http');
const { isValidEmail, isValidPhone, parseOptionalCoord, cleanText } = require('../utils/validation');
const { logAudit, withTransaction } = require('../db/database');
const { generateOtp } = require('../utils/qr');

const PUBLIC_ROLES = ['provider', 'consumer', 'ngo'];

function hashResetCode(code) {
  return crypto.createHmac('sha256', config.SESSION_SECRET).update(String(code)).digest('hex');
}

function hydrateUserWithProfile(db, userRow) {
  const base = sanitizeUser(userRow);
  if (!base) return null;
  if (base.role === 'provider') {
    base.provider_profile = db.prepare(`SELECT * FROM provider_profiles WHERE user_id = ?`).get(base.id) || null;
  } else if (base.role === 'ngo') {
    base.ngo_profile = db.prepare(`SELECT * FROM ngo_profiles WHERE user_id = ?`).get(base.id) || null;
  }
  return base;
}

async function register(req, res, db) {
  const body = await readJsonBody(req);
  const name = cleanText(body.name, 80);
  const email = cleanText(body.email, 160).toLowerCase();
  const phone = cleanText(body.phone, 24);
  const password = String(body.password || '');
  const role = cleanText(body.role, 20).toLowerCase();
  const orgName = cleanText(body.organization_name, 120);
  const address = cleanText(body.address, 200);
  const lat = parseOptionalCoord(body.lat, -90, 90);
  const lng = parseOptionalCoord(body.lng, -180, 180);
  const prefs = Array.isArray(body.dietary_preferences)
    ? body.dietary_preferences.map((p) => cleanText(p, 30)).filter(Boolean).slice(0, 8)
    : [];

  if (name.length < 2) throw new HttpError(400, 'Name must be at least 2 characters.');
  if (!isValidEmail(email)) throw new HttpError(400, 'Please enter a valid email address.');
  if (!isValidPhone(phone)) throw new HttpError(400, 'Please enter a valid phone number.');
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
  if (!PUBLIC_ROLES.includes(role)) {
    throw new HttpError(400, 'Role must be provider, consumer, or ngo. Administrator accounts cannot be self-assigned.');
  }
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    throw new HttpError(400, 'Invalid latitude or longitude coordinates.');
  }
  if ((role === 'provider' || role === 'ngo') && orgName.length < 2) {
    throw new HttpError(400, 'Organization name is required for providers and NGOs.');
  }

  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
  if (existing) {
    throw new HttpError(409, 'An account with this email already exists.');
  }

  const now = Date.now();
  const passwordHash = hashPassword(password);
  // NGOs start unverified (0) until reviewed/verified by an Administrator
  const initialVerified = role === 'ngo' ? 0 : 1;

  const userId = withTransaction(db, () => {
    const result = db.prepare(`
      INSERT INTO users (
        name, email, phone, password_hash, role, organization_name,
        address, lat, lng, dietary_preferences, is_verified, is_active, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
    `).run(
      name,
      email,
      phone,
      passwordHash,
      role,
      orgName,
      address,
      lat,
      lng,
      JSON.stringify(prefs),
      initialVerified,
      now,
      now
    );

    const newUserId = Number(result.lastInsertRowid);

    if (role === 'provider') {
      db.prepare(`
        INSERT INTO provider_profiles (user_id, provider_type, operating_hours, pickup_instructions, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        newUserId,
        cleanText(body.provider_type, 60) || 'Restaurant / Mess',
        cleanText(body.operating_hours, 120),
        cleanText(body.pickup_instructions, 200),
        now
      );
    } else if (role === 'ngo') {
      db.prepare(`
        INSERT INTO ngo_profiles (
          user_id, registration_number, service_area, capacity_per_day, verification_status, updated_at
        ) VALUES (?, ?, ?, ?, 'Pending', ?)
      `).run(
        newUserId,
        cleanText(body.registration_number, 80),
        cleanText(body.service_area, 120) || address,
        Math.max(1, Math.min(5000, Number(body.capacity_per_day) || 50)),
        now
      );
    }

    return newUserId;
  });

  const userRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId);
  const session = createSession(db, userId);
  setSessionCookie(res, session.rawToken);
  logAudit(db, userId, 'USER_REGISTERED', 'user', userId, { role, email, is_verified: Boolean(initialVerified) });

  sendJson(res, 201, {
    user: hydrateUserWithProfile(db, userRow),
    token: session.rawToken
  });
}

async function login(req, res, db) {
  const body = await readJsonBody(req);
  const email = cleanText(body.email, 160).toLowerCase();
  const password = String(body.password || '');

  if (!isValidEmail(email) || !password) {
    throw new HttpError(400, 'Email and password are required.');
  }

  const userRow = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email);
  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    throw new HttpError(401, 'Invalid email or password.');
  }
  if (!userRow.is_active) {
    throw new HttpError(403, 'This account has been deactivated by an administrator.');
  }

  const session = createSession(db, userRow.id);
  setSessionCookie(res, session.rawToken);
  logAudit(db, userRow.id, 'USER_LOGIN', 'user', userRow.id, { role: userRow.role });

  sendJson(res, 200, {
    user: hydrateUserWithProfile(db, userRow),
    token: session.rawToken
  });
}

async function logout(req, res, db, currentUser) {
  const token = extractToken(req);
  if (token) {
    deleteSession(db, token);
  }
  clearSessionCookie(res);
  if (currentUser) {
    logAudit(db, currentUser.id, 'USER_LOGOUT', 'user', currentUser.id, {});
  }
  sendJson(res, 200, { ok: true });
}

async function me(req, res, db, currentUser) {
  if (!currentUser) {
    sendJson(res, 200, { user: null });
    return;
  }
  const row = db.prepare(`SELECT * FROM users WHERE id = ?`).get(currentUser.id);
  sendJson(res, 200, { user: hydrateUserWithProfile(db, row) });
}

async function updateProfile(req, res, db, currentUser) {
  requireAuth(currentUser);
  const body = await readJsonBody(req);
  const name = body.name !== undefined ? cleanText(body.name, 80) : currentUser.name;
  const phone = body.phone !== undefined ? cleanText(body.phone, 24) : currentUser.phone;
  const orgName = body.organization_name !== undefined ? cleanText(body.organization_name, 120) : currentUser.organization_name;
  const address = body.address !== undefined ? cleanText(body.address, 200) : currentUser.address;
  const lat = body.lat !== undefined ? parseOptionalCoord(body.lat, -90, 90) : currentUser.lat;
  const lng = body.lng !== undefined ? parseOptionalCoord(body.lng, -180, 180) : currentUser.lng;
  const prefs = body.dietary_preferences !== undefined
    ? (Array.isArray(body.dietary_preferences) ? body.dietary_preferences.map((p) => cleanText(p, 30)).filter(Boolean).slice(0, 8) : [])
    : currentUser.dietary_preferences;

  if (name.length < 2) throw new HttpError(400, 'Name must be at least 2 characters.');
  if (!isValidPhone(phone)) throw new HttpError(400, 'Please enter a valid phone number.');
  if (Number.isNaN(lat) || Number.isNaN(lng)) throw new HttpError(400, 'Invalid coordinates.');

  const now = Date.now();
  withTransaction(db, () => {
    db.prepare(`
      UPDATE users
      SET name = ?, phone = ?, organization_name = ?, address = ?, lat = ?, lng = ?, dietary_preferences = ?, updated_at = ?
      WHERE id = ?
    `).run(name, phone, orgName, address, lat, lng, JSON.stringify(prefs), now, currentUser.id);

    if (currentUser.role === 'provider') {
      db.prepare(`
        INSERT INTO provider_profiles (user_id, provider_type, operating_hours, pickup_instructions, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          provider_type = COALESCE(excluded.provider_type, provider_profiles.provider_type),
          operating_hours = excluded.operating_hours,
          pickup_instructions = excluded.pickup_instructions,
          updated_at = excluded.updated_at
      `).run(
        currentUser.id,
        cleanText(body.provider_type, 60) || 'Restaurant / Mess',
        cleanText(body.operating_hours, 120),
        cleanText(body.pickup_instructions, 200),
        now
      );
    } else if (currentUser.role === 'ngo') {
      db.prepare(`
        INSERT INTO ngo_profiles (user_id, registration_number, service_area, capacity_per_day, verification_status, updated_at)
        VALUES (?, ?, ?, ?, 'Pending', ?)
        ON CONFLICT(user_id) DO UPDATE SET
          registration_number = excluded.registration_number,
          service_area = excluded.service_area,
          capacity_per_day = excluded.capacity_per_day,
          updated_at = excluded.updated_at
      `).run(
        currentUser.id,
        cleanText(body.registration_number, 80),
        cleanText(body.service_area, 120) || address,
        Math.max(1, Math.min(5000, Number(body.capacity_per_day) || 50)),
        now
      );
    }
  });

  const updated = db.prepare(`SELECT * FROM users WHERE id = ?`).get(currentUser.id);
  logAudit(db, currentUser.id, 'PROFILE_UPDATED', 'user', currentUser.id, {});
  sendJson(res, 200, { user: hydrateUserWithProfile(db, updated) });
}

/**
 * Initiates a password reset request with a single-use 6-digit code valid for 15 minutes.
 * Never reveals whether an email exists in production responses.
 */
async function forgotPassword(req, res, db) {
  const body = await readJsonBody(req);
  const email = cleanText(body.email, 160).toLowerCase();
  if (!isValidEmail(email)) {
    throw new HttpError(400, 'Please enter a valid email address.');
  }

  const user = db.prepare(`SELECT id, email, is_active FROM users WHERE email = ?`).get(email);
  let devCode = null;

  if (user && user.is_active) {
    const now = Date.now();
    const code = generateOtp();
    const codeHash = hashResetCode(code);
    db.prepare(`UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL`).run(now, user.id);
    db.prepare(`
      INSERT INTO password_resets (user_id, code_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?)
    `).run(user.id, codeHash, now + config.PASSWORD_RESET_TTL_MS, now);

    logAudit(db, user.id, 'PASSWORD_RESET_REQUESTED', 'user', user.id, { email });
    if (config.ALLOW_DEV_RESET_PREVIEW && config.NODE_ENV !== 'production') {
      devCode = code;
    }
  }

  sendJson(res, 200, {
    ok: true,
    message: 'If an active account exists for that email, a 6-digit reset code has been generated (valid for 15 minutes).',
    ...(devCode ? { dev_reset_code: devCode } : {})
  });
}

/**
 * Verifies the reset code, updates the password hash, consumes the token,
 * and revokes existing sessions for security.
 */
async function resetPassword(req, res, db) {
  const body = await readJsonBody(req);
  const email = cleanText(body.email, 160).toLowerCase();
  const code = cleanText(body.code, 20);
  const newPassword = String(body.new_password || '');

  if (!isValidEmail(email)) throw new HttpError(400, 'Valid email is required.');
  if (!code) throw new HttpError(400, 'Reset verification code is required.');
  if (newPassword.length < 6) throw new HttpError(400, 'New password must be at least 6 characters.');

  const user = db.prepare(`SELECT id, is_active FROM users WHERE email = ?`).get(email);
  if (!user || !user.is_active) {
    throw new HttpError(400, 'Invalid email or expired reset code.');
  }

  const now = Date.now();
  const codeHash = hashResetCode(code);
  const resetRow = db.prepare(`
    SELECT id FROM password_resets
    WHERE user_id = ? AND code_hash = ? AND used_at IS NULL AND expires_at > ?
    ORDER BY created_at DESC LIMIT 1
  `).get(user.id, codeHash, now);

  if (!resetRow) {
    throw new HttpError(400, 'Invalid or expired reset verification code.');
  }

  const newHash = hashPassword(newPassword);
  withTransaction(db, () => {
    db.prepare(`UPDATE password_resets SET used_at = ? WHERE id = ?`).run(now, resetRow.id);
    db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(newHash, now, user.id);
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(user.id);
    logAudit(db, user.id, 'PASSWORD_RESET_COMPLETED', 'user', user.id, {});
  });

  clearSessionCookie(res);
  sendJson(res, 200, { ok: true, message: 'Password updated successfully. You can now sign in with your new password.' });
}

module.exports = {
  register,
  login,
  logout,
  me,
  updateProfile,
  forgotPassword,
  resetPassword,
  hydrateUserWithProfile
};
