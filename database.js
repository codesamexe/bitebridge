'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../config');

/**
 * Migrates any existing Phase 1 SQLite database tables whose CHECK constraints
 * lacked the Phase 2 status values ('Partially Reserved', 'Fully Reserved',
 * 'Pending', 'Ready for Collection', 'Completed').
 */
function migrateExistingTablesIfNeeded(db) {
  const flRow = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'food_listings'`).get();
  if (flRow && flRow.sql && !flRow.sql.includes('Partially Reserved')) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE food_listings_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          listing_type TEXT NOT NULL CHECK(listing_type IN ('sell','donate')),
          title TEXT NOT NULL,
          description TEXT DEFAULT '',
          category TEXT NOT NULL CHECK(category IN ('Veg','Non-Veg','Vegan','Bakery','Beverage','Other')),
          dietary_tags TEXT NOT NULL DEFAULT '[]',
          ingredients TEXT,
          allergens TEXT,
          nutrition_info TEXT,
          quantity_text TEXT NOT NULL,
          total_servings INTEGER NOT NULL CHECK(total_servings >= 1),
          available_servings INTEGER NOT NULL CHECK(available_servings >= 0),
          estimated_weight_kg REAL,
          price_per_serving REAL NOT NULL DEFAULT 0 CHECK(price_per_serving >= 0),
          prepared_at INTEGER NOT NULL,
          safe_until INTEGER NOT NULL,
          pickup_address TEXT NOT NULL,
          lat REAL,
          lng REAL,
          pickup_available INTEGER NOT NULL DEFAULT 1,
          delivery_available INTEGER NOT NULL DEFAULT 0,
          image_url TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'Available' CHECK(status IN ('Available','Partially Reserved','Fully Reserved','Reserved','Confirmed','Ready for Collection','Ready for Pickup','Completed','Collected','Cancelled','Rejected','Expired')),
          is_demo INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO food_listings_new SELECT * FROM food_listings;
        DROP TABLE food_listings;
        ALTER TABLE food_listings_new RENAME TO food_listings;

        CREATE TABLE reservations_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          listing_id INTEGER NOT NULL REFERENCES food_listings(id) ON DELETE CASCADE,
          consumer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          quantity INTEGER NOT NULL CHECK(quantity >= 1),
          fulfillment_mode TEXT NOT NULL CHECK(fulfillment_mode IN ('Self-pickup','Delivery')),
          delivery_address TEXT DEFAULT '',
          distance_km REAL,
          food_total REAL NOT NULL DEFAULT 0,
          delivery_fee REAL NOT NULL DEFAULT 0,
          total_amount REAL NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Reserved','Confirmed','Ready for Collection','Ready for Pickup','Collected','Cancelled','Rejected','Expired')),
          verification_code TEXT NOT NULL,
          notes TEXT DEFAULT '',
          rejection_reason TEXT DEFAULT '',
          is_demo INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO reservations_new SELECT * FROM reservations;
        DROP TABLE reservations;
        ALTER TABLE reservations_new RENAME TO reservations;

        CREATE TABLE donations_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          listing_id INTEGER NOT NULL UNIQUE REFERENCES food_listings(id) ON DELETE CASCADE,
          provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          ngo_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          servings INTEGER NOT NULL CHECK(servings >= 1),
          status TEXT NOT NULL DEFAULT 'Available' CHECK(status IN ('Available','Pending','Reserved','Confirmed','Ready for Collection','Ready for Pickup','Collected','Cancelled','Rejected','Expired')),
          verification_code TEXT NOT NULL,
          rejection_reason TEXT DEFAULT '',
          notes TEXT DEFAULT '',
          is_demo INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO donations_new SELECT * FROM donations;
        DROP TABLE donations;
        ALTER TABLE donations_new RENAME TO donations;
        COMMIT;
      `);
    } catch (err) {
      try { db.exec('ROLLBACK;'); } catch (_) {}
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }
}

/**
 * Opens and initializes a SQLite database with WAL mode, foreign keys,
 * and schema migrations.
 */
function createDatabase(dbPath = config.DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  migrateExistingTablesIfNeeded(db);
  const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  db.exec(schemaSql);

  return db;
}

/**
 * Executes a callback inside an IMMEDIATE SQLite transaction to serialize
 * concurrent writers and prevent overselling race conditions.
 */
function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch (_) {
      // Ignore rollback error if transaction already closed
    }
    throw err;
  }
}

/**
 * Records an immutable audit trail entry.
 */
function logAudit(db, actorId, action, entityType, entityId = null, details = '') {
  const detailStr = typeof details === 'string' ? details : JSON.stringify(details);
  db.prepare(`
    INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(actorId || null, action, entityType, entityId, detailStr, Date.now());
}

/**
 * Records AI agent activity into the dedicated ai_agent_activity table.
 */
function logAiActivity(db, agentName, action, actorId = null, inputSummary = '', outputSummary = '', executionMs = 0) {
  try {
    db.prepare(`
      INSERT INTO ai_agent_activity (agent_name, action, actor_id, input_summary, output_summary, execution_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      agentName,
      action,
      actorId || null,
      String(inputSummary || '').slice(0, 300),
      String(outputSummary || '').slice(0, 300),
      Math.max(0, Math.round(Number(executionMs) || 0)),
      Date.now()
    );
  } catch {
    // Non-blocking audit logging
  }
}

/**
 * Marks overdue listings, open reservations, and unclaimed donations as Expired.
 * Also writes provider_history snapshots for newly expired listings if not yet logged.
 */
function syncExpiredRecords(db, now = Date.now()) {
  const expiredListings = db.prepare(`
    SELECT id, provider_id, total_servings, available_servings, prepared_at, safe_until
    FROM food_listings
    WHERE safe_until <= ?
      AND status IN ('Available', 'Partially Reserved', 'Fully Reserved', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup')
  `).all(now);

  if (expiredListings.length === 0) return 0;

  return withTransaction(db, () => {
    let count = 0;
    const updListing = db.prepare(`UPDATE food_listings SET status = 'Expired', updated_at = ? WHERE id = ?`);
    const updRes = db.prepare(`
      UPDATE reservations
      SET status = 'Expired', updated_at = ?
      WHERE listing_id = ? AND status IN ('Pending', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup')
    `);
    const updDon = db.prepare(`
      UPDATE donations
      SET status = 'Expired', updated_at = ?
      WHERE listing_id = ? AND status IN ('Available', 'Pending', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup')
    `);
    const checkHistory = db.prepare(`SELECT id FROM provider_history WHERE listing_id = ? LIMIT 1`);
    const insHistory = db.prepare(`
      INSERT INTO provider_history (
        provider_id, listing_id, day_of_week, meal_window,
        listed_servings, collected_servings, expired_servings, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const row of expiredListings) {
      updListing.run(now, row.id);
      updRes.run(now, row.id);
      updDon.run(now, row.id);
      count += 1;

      if (!checkHistory.get(row.id)) {
        const dt = new Date(row.prepared_at);
        const hr = dt.getHours();
        const mealWindow = hr < 11 ? 'breakfast' : hr < 15 ? 'lunch' : hr < 19 ? 'snacks' : 'dinner';
        const collected = Math.max(0, row.total_servings - row.available_servings);
        insHistory.run(
          row.provider_id,
          row.id,
          dt.getDay(),
          mealWindow,
          row.total_servings,
          collected,
          row.available_servings,
          now
        );
      }
    }
    return count;
  });
}

module.exports = {
  createDatabase,
  withTransaction,
  logAudit,
  logAiActivity,
  syncExpiredRecords
};
