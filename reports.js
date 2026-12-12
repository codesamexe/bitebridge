'use strict';

const { requireAuth, requireRole } = require('../middleware/auth');
const { HttpError, readJsonBody, sendJson } = require('../middleware/http');
const { cleanText } = require('../utils/validation');
const { logAudit } = require('../db/database');

async function listReports(req, res, db, currentUser) {
  requireAuth(currentUser);
  let rows;
  if (currentUser.role === 'admin') {
    rows = db.prepare(`
      SELECT r.*, u.name AS reporter_name, u.email AS reporter_email, u.role AS reporter_role,
             f.title AS listing_title
      FROM reports r
      JOIN users u ON u.id = r.reporter_id
      LEFT JOIN food_listings f ON f.id = r.listing_id
      ORDER BY r.created_at DESC
    `).all();
  } else {
    rows = db.prepare(`
      SELECT r.*, f.title AS listing_title
      FROM reports r
      LEFT JOIN food_listings f ON f.id = r.listing_id
      WHERE r.reporter_id = ?
      ORDER BY r.created_at DESC
    `).all(currentUser.id);
  }
  sendJson(res, 200, { reports: rows });
}

async function createReport(req, res, db, currentUser) {
  requireAuth(currentUser);
  const body = await readJsonBody(req);
  const category = cleanText(body.category, 50) || 'General Issue';
  const description = cleanText(body.description, 500);
  const listingId = body.listing_id ? Number(body.listing_id) : null;
  const reservationId = body.reservation_id ? Number(body.reservation_id) : null;

  if (description.length < 8) {
    throw new HttpError(400, 'Please provide a clear description (at least 8 characters).');
  }

  const now = Date.now();
  const ins = db.prepare(`
    INSERT INTO reports (reporter_id, listing_id, reservation_id, category, description, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'Open', ?, ?)
  `).run(currentUser.id, listingId, reservationId, category, description, now, now);

  const reportId = Number(ins.lastInsertRowid);
  logAudit(db, currentUser.id, 'REPORT_CREATED', 'report', reportId, { category });

  const created = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId);
  sendJson(res, 201, { report: created });
}

async function updateReport(req, res, db, currentUser, _query, id) {
  requireRole(currentUser, ['admin']);
  const reportId = Number(id);
  const body = await readJsonBody(req);
  const status = cleanText(body.status, 30);
  const adminNotes = cleanText(body.admin_notes, 400);

  if (!['Open', 'In Review', 'Resolved', 'Dismissed'].includes(status)) {
    throw new HttpError(400, 'Invalid report status.');
  }

  const existing = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId);
  if (!existing) throw new HttpError(404, 'Report not found.');

  db.prepare(`
    UPDATE reports
    SET status = ?, admin_notes = ?, resolved_by = ?, updated_at = ?
    WHERE id = ?
  `).run(status, adminNotes, currentUser.id, Date.now(), reportId);

  logAudit(db, currentUser.id, 'REPORT_UPDATED', 'report', reportId, { status });
  const updated = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId);
  sendJson(res, 200, { report: updated });
}

module.exports = {
  listReports,
  createReport,
  updateReport
};
