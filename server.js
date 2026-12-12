'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { URL } = require('node:url');

const config = require('./config');
const { createDatabase, syncExpiredRecords } = require('./db/database');
const { seedDatabase } = require('./db/seed');
const { resolveUser } = require('./middleware/auth');
const { HttpError, sendError, sendJson } = require('./middleware/http');
const { createRateLimiter } = require('./middleware/rateLimit');

const authRoutes = require('./routes/auth');
const listingRoutes = require('./routes/listings');
const reservationRoutes = require('./routes/reservations');
const donationRoutes = require('./routes/donations');
const notificationRoutes = require('./routes/notifications');
const reportRoutes = require('./routes/reports');
const aiRoutes = require('./routes/ai');
const adminRoutes = require('./routes/admin');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function serveStaticFile(res, baseDir, relPath) {
  const safeRel = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.resolve(baseDir, safeRel);
  if (!fullPath.startsWith(path.resolve(baseDir))) {
    res.statusCode = 403;
    res.end('Forbidden');
    return true;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return false;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (['.jpg', '.jpeg', '.png', '.webp', '.svg', '.ico'].includes(ext)) {
    res.setHeader('Cache-Control', 'public, max-age=3600');
  }
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

/**
 * Builds the BiteBridge HTTP server instance with an injected SQLite database.
 */
function createAppServer(db, options = {}) {
  const authLimiter = createRateLimiter({ windowMs: 60 * 1000, max: options.authRateLimitMax || 25 });
  const apiLimiter = createRateLimiter({ windowMs: 60 * 1000, max: options.apiRateLimitMax || 180 });

  return http.createServer(async (req, res) => {
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

      const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(parsedUrl.pathname);
      const query = parsedUrl.searchParams;
      const method = (req.method || 'GET').toUpperCase();

      // Serve uploaded images securely
      if (method === 'GET' && pathname.startsWith('/uploads/')) {
        const rel = pathname.slice('/uploads/'.length);
        if (serveStaticFile(res, config.UPLOAD_DIR, rel)) return;
        throw new HttpError(404, 'Uploaded file not found.');
      }

      // API Router
      if (pathname.startsWith('/api/')) {
        apiLimiter(req, res, 'api');
        if (
          pathname === '/api/auth/login' ||
          pathname === '/api/auth/register' ||
          pathname === '/api/auth/forgot-password' ||
          pathname === '/api/auth/reset-password'
        ) {
          authLimiter(req, res, 'auth');
        }

        const currentUser = resolveUser(db, req);

        if (method === 'GET' && pathname === '/api/health') {
          sendJson(res, 200, { status: 'ok', timestamp: Date.now() });
          return;
        }

        // Auth routes
        if (method === 'POST' && pathname === '/api/auth/register') return await authRoutes.register(req, res, db, currentUser);
        if (method === 'POST' && pathname === '/api/auth/login') return await authRoutes.login(req, res, db, currentUser);
        if (method === 'POST' && pathname === '/api/auth/logout') return await authRoutes.logout(req, res, db, currentUser);
        if (method === 'GET' && pathname === '/api/auth/me') return await authRoutes.me(req, res, db, currentUser);
        if (method === 'PATCH' && pathname === '/api/auth/profile') return await authRoutes.updateProfile(req, res, db, currentUser);
        if (method === 'POST' && pathname === '/api/auth/forgot-password') return await authRoutes.forgotPassword(req, res, db);
        if (method === 'POST' && pathname === '/api/auth/reset-password') return await authRoutes.resetPassword(req, res, db);

        // Upload route
        if (method === 'POST' && pathname === '/api/uploads/image') return await listingRoutes.uploadImage(req, res, db, currentUser);

        // Listings routes
        if (method === 'GET' && pathname === '/api/listings') return await listingRoutes.listListings(req, res, db, currentUser, query);
        if (method === 'POST' && pathname === '/api/listings') return await listingRoutes.createListing(req, res, db, currentUser);
        let m = pathname.match(/^\/api\/listings\/(\d+)$/);
        if (m) {
          if (method === 'GET') return await listingRoutes.getListing(req, res, db, currentUser, query, m[1]);
          if (method === 'PATCH') return await listingRoutes.updateListing(req, res, db, currentUser, query, m[1]);
          if (method === 'DELETE') return await listingRoutes.deleteListing(req, res, db, currentUser, query, m[1]);
        }

        // Reservations routes
        if (method === 'GET' && pathname === '/api/reservations') return await reservationRoutes.listReservations(req, res, db, currentUser);
        if (method === 'POST' && pathname === '/api/reservations') return await reservationRoutes.createReservation(req, res, db, currentUser);
        m = pathname.match(/^\/api\/reservations\/(\d+)\/status$/);
        if (m && method === 'PATCH') return await reservationRoutes.updateReservationStatus(req, res, db, currentUser, query, m[1]);

        // Donations routes
        if (method === 'GET' && pathname === '/api/donations') return await donationRoutes.listDonations(req, res, db, currentUser);
        m = pathname.match(/^\/api\/donations\/(\d+)\/accept$/);
        if (m && method === 'POST') return await donationRoutes.acceptDonation(req, res, db, currentUser, query, m[1]);
        m = pathname.match(/^\/api\/donations\/(\d+)\/reject$/);
        if (m && method === 'POST') return await donationRoutes.rejectDonation(req, res, db, currentUser, query, m[1]);
        m = pathname.match(/^\/api\/donations\/(\d+)\/status$/);
        if (m && method === 'PATCH') return await donationRoutes.updateDonationStatus(req, res, db, currentUser, query, m[1]);

        // Notifications routes
        if (method === 'GET' && pathname === '/api/notifications') return await notificationRoutes.listNotifications(req, res, db, currentUser);
        if (method === 'POST' && pathname === '/api/notifications/read') return await notificationRoutes.markNotificationsRead(req, res, db, currentUser);
        m = pathname.match(/^\/api\/notifications\/(\d+)\/read$/);
        if (m && method === 'POST') return await notificationRoutes.markNotificationsRead(req, res, db, currentUser, query, m[1]);

        // Reports routes
        if (method === 'GET' && pathname === '/api/reports') return await reportRoutes.listReports(req, res, db, currentUser);
        if (method === 'POST' && pathname === '/api/reports') return await reportRoutes.createReport(req, res, db, currentUser);
        m = pathname.match(/^\/api\/reports\/(\d+)$/);
        if (m && method === 'PATCH') return await reportRoutes.updateReport(req, res, db, currentUser, query, m[1]);

        // AI Agent routes
        if (method === 'GET' && pathname === '/api/ai/overview') return await aiRoutes.aiOverview(req, res, db, currentUser);
        if (method === 'GET' && pathname === '/api/ai/telemetry') return await aiRoutes.aiTelemetry(req, res, db, currentUser, query);
        if (method === 'GET' && pathname === '/api/ai/surplus-prediction') return await aiRoutes.aiSurplusPrediction(req, res, db, currentUser, query);
        if (method === 'POST' && pathname === '/api/ai/surplus-prediction/correct') return await aiRoutes.aiSurplusCorrect(req, res, db, currentUser);
        if (method === 'GET' && pathname === '/api/ai/match') return await aiRoutes.aiMatch(req, res, db, currentUser, query);
        if (method === 'POST' && pathname === '/api/ai/urgency/scan') return await aiRoutes.aiUrgencyScan(req, res, db, currentUser);
        if (method === 'GET' && pathname === '/api/ai/impact') return await aiRoutes.aiImpact(req, res, db, currentUser, query);
        if (method === 'GET' && pathname === '/api/ai/impact/export') return await aiRoutes.aiImpactExport(req, res, db, currentUser, query);
        if (method === 'POST' && pathname === '/api/ai/nutrilife/ask') return await aiRoutes.aiNutrilifeAsk(req, res, db, currentUser);
        if (method === 'POST' && pathname === '/api/ai/chat') return await aiRoutes.aiChat(req, res, db, currentUser);

        // Admin routes
        if (method === 'GET' && pathname === '/api/admin/overview') return await adminRoutes.adminOverview(req, res, db, currentUser);
        m = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
        if (m && method === 'PATCH') return await adminRoutes.adminUpdateUser(req, res, db, currentUser, query, m[1]);

        throw new HttpError(404, `API endpoint not found: ${method} ${pathname}`);
      }

      // Static frontend files
      if (method === 'GET') {
        const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
        if (serveStaticFile(res, config.PUBLIC_DIR, rel)) return;
        if (!path.extname(pathname) && serveStaticFile(res, config.PUBLIC_DIR, 'index.html')) return;
      }

      res.statusCode = 404;
      res.end('Not found');
    } catch (err) {
      sendError(res, err);
    }
  });
}

if (require.main === module) {
  const db = createDatabase();
  if (config.AUTO_SEED_DEMO) {
    seedDatabase(db);
  }
  syncExpiredRecords(db);
  const server = createAppServer(db);
  const timer = setInterval(() => {
    try {
      syncExpiredRecords(db);
    } catch (e) {
      console.error('[Expiry Sync Error]', e);
    }
  }, 60 * 1000);
  timer.unref();

  server.listen(config.PORT, config.HOST, () => {
    console.log(`BiteBridge server listening at http://${config.HOST}:${config.PORT}`);
  });
}

module.exports = {
  createAppServer
};
