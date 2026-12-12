'use strict';

const { requireAuth } = require('../middleware/auth');
const { sendJson } = require('../middleware/http');

async function listNotifications(req, res, db, currentUser) {
  requireAuth(currentUser);
  const rows = db.prepare(`
    SELECT * FROM notifications
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 40
  `).all(currentUser.id);
  const unreadCount = rows.filter((r) => !r.is_read).length;
  sendJson(res, 200, {
    notifications: rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })),
    unread_count: unreadCount
  });
}

async function markNotificationsRead(req, res, db, currentUser, _query, id = null) {
  requireAuth(currentUser);
  if (id) {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?`)
      .run(Number(id), currentUser.id);
  } else {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(currentUser.id);
  }
  sendJson(res, 200, { ok: true });
}

module.exports = {
  listNotifications,
  markNotificationsRead
};
