'use strict';

const { requireRole, sanitizeUser } = require('../middleware/auth');
const { HttpError, readJsonBody, sendJson } = require('../middleware/http');
const { cleanText } = require('../utils/validation');
const { logAudit, syncExpiredRecords } = require('../db/database');
const { getImpactAnalytics } = require('../agents/impactAnalytics');

async function adminOverview(req, res, db, currentUser) {
  requireRole(currentUser, ['admin']);
  syncExpiredRecords(db);

  const users = db.prepare(`
    SELECT u.*, np.registration_number AS ngo_registration, np.service_area AS ngo_service_area,
           np.verification_status AS ngo_verification_status
    FROM users u
    LEFT JOIN ngo_profiles np ON np.user_id = u.id
    ORDER BY u.created_at DESC
  `).all().map((u) => ({
    ...sanitizeUser(u),
    ngo_registration: u.ngo_registration || '',
    ngo_service_area: u.ngo_service_area || '',
    ngo_verification_status: u.ngo_verification_status || ''
  }));

  const listings = db.prepare(`
    SELECT f.*, u.name AS provider_name, u.organization_name AS provider_org
    FROM food_listings f
    JOIN users u ON u.id = f.provider_id
    ORDER BY f.created_at DESC
    LIMIT 100
  `).all();

  const reservations = db.prepare(`
    SELECT r.*, f.title AS listing_title, c.name AS consumer_name, p.organization_name AS provider_org
    FROM reservations r
    JOIN food_listings f ON f.id = r.listing_id
    JOIN users c ON c.id = r.consumer_id
    JOIN users p ON p.id = f.provider_id
    ORDER BY r.created_at DESC
    LIMIT 100
  `).all();

  const donations = db.prepare(`
    SELECT d.*, f.title, p.organization_name AS provider_org, n.organization_name AS ngo_org
    FROM donations d
    JOIN food_listings f ON f.id = d.listing_id
    JOIN users p ON p.id = d.provider_id
    LEFT JOIN users n ON n.id = d.ngo_id
    ORDER BY d.created_at DESC
    LIMIT 100
  `).all();

  const reports = db.prepare(`
    SELECT r.*, u.name AS reporter_name, u.email AS reporter_email, f.title AS listing_title
    FROM reports r
    JOIN users u ON u.id = r.reporter_id
    LEFT JOIN food_listings f ON f.id = r.listing_id
    ORDER BY r.created_at DESC
    LIMIT 100
  `).all();

  const auditLogs = db.prepare(`
    SELECT a.*, u.name AS actor_name, u.role AS actor_role
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.actor_id
    ORDER BY a.created_at DESC
    LIMIT 80
  `).all();

  const aiActivity = db.prepare(`
    SELECT a.*, u.name AS actor_name
    FROM ai_agent_activity a
    LEFT JOIN users u ON u.id = a.actor_id
    ORDER BY a.created_at DESC
    LIMIT 40
  `).all();

  const impact = getImpactAnalytics(db);

  sendJson(res, 200, {
    users,
    listings,
    reservations,
    donations,
    reports,
    audit_logs: auditLogs,
    ai_activity: aiActivity,
    impact
  });
}

async function adminUpdateUser(req, res, db, currentUser, _query, id) {
  requireRole(currentUser, ['admin']);
  const targetId = Number(id);
  const body = await readJsonBody(req);
  const target = db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId);
  if (!target) throw new HttpError(404, 'User not found.');

  const nextRole = body.role ? cleanText(body.role, 20) : target.role;
  if (!['provider', 'consumer', 'ngo', 'admin'].includes(nextRole)) {
    throw new HttpError(400, 'Invalid role.');
  }
  const nextActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : target.is_active;
  const nextVerified = body.is_verified !== undefined ? (body.is_verified ? 1 : 0) : target.is_verified;

  if (targetId === currentUser.id && (!nextActive || nextRole !== 'admin')) {
    throw new HttpError(400, 'You cannot deactivate or demote your own admin session.');
  }

  const now = Date.now();
  db.prepare(`
    UPDATE users SET role = ?, is_active = ?, is_verified = ?, updated_at = ? WHERE id = ?
  `).run(nextRole, nextActive, nextVerified, now, targetId);

  if (nextRole === 'ngo') {
    const verStatus = nextVerified ? 'Verified' : 'Pending';
    db.prepare(`
      INSERT INTO ngo_profiles (user_id, verification_status, verified_by, verified_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        verification_status = excluded.verification_status,
        verified_by = excluded.verified_by,
        verified_at = excluded.verified_at,
        updated_at = excluded.updated_at
    `).run(targetId, verStatus, currentUser.id, nextVerified ? now : null, now);
  }

  logAudit(db, currentUser.id, 'ADMIN_USER_UPDATED', 'user', targetId, {
    role: nextRole,
    is_active: Boolean(nextActive),
    is_verified: Boolean(nextVerified)
  });

  const updated = db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId);
  sendJson(res, 200, { user: sanitizeUser(updated) });
}

module.exports = {
  adminOverview,
  adminUpdateUser
};
