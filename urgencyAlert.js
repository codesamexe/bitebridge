'use strict';

const { haversineKm } = require('../utils/validation');
const { logAiActivity } = require('../db/database');

const SAFETY_DISCLAIMER =
  'Urgency reflects collection deadline proximity only and is NOT a food safety certification. Providers remain responsible for food quality and safe handling.';

/**
 * Agent 3: Intelligent Alert / Food Urgency Agent
 * Classifies listings into Normal, Moderate, High Urgency, or Expired.
 */
function classifyUrgency(safeUntilMs, availableServings = 1, now = Date.now()) {
  const diffMs = Number(safeUntilMs) - now;
  const minutesRemaining = Math.floor(diffMs / 60000);

  if (diffMs <= 0) {
    return {
      level: 'Expired',
      priority_rank: 4,
      minutes_remaining: 0,
      time_label: 'Expired',
      reservable: false,
      safety_disclaimer: SAFETY_DISCLAIMER
    };
  }

  const hours = Math.floor(minutesRemaining / 60);
  const mins = minutesRemaining % 60;
  const timeLabel = hours > 0 ? `${hours}h ${mins}m` : `${minutesRemaining}m`;

  if (minutesRemaining <= 60) {
    return {
      level: 'High Urgency',
      priority_rank: 1,
      minutes_remaining: minutesRemaining,
      time_label: timeLabel,
      reservable: availableServings > 0,
      safety_disclaimer: SAFETY_DISCLAIMER
    };
  }

  if (minutesRemaining <= 180) {
    return {
      level: 'Moderate',
      priority_rank: 2,
      minutes_remaining: minutesRemaining,
      time_label: timeLabel,
      reservable: availableServings > 0,
      safety_disclaimer: SAFETY_DISCLAIMER
    };
  }

  return {
    level: 'Normal',
    priority_rank: 3,
    minutes_remaining: minutesRemaining,
    time_label: timeLabel,
    reservable: availableServings > 0,
    safety_disclaimer: SAFETY_DISCLAIMER
  };
}

/**
 * Dispatches deduplicated in-app alerts to nearby consumers/NGOs and
 * warns providers if their listing is nearing expiry.
 */
function dispatchAlertsForListing(db, listing) {
  const started = Date.now();
  const now = started;
  const urgency = classifyUrgency(listing.safe_until, listing.available_servings, now);
  if (urgency.level === 'Expired' || listing.available_servings <= 0) return 0;

  const targetRole = listing.listing_type === 'donate' ? 'ngo' : 'consumer';
  const recipients = db.prepare(`
    SELECT id, lat, lng, dietary_preferences
    FROM users
    WHERE role = ? AND is_active = 1 AND id != ?
  `).all(targetRole, listing.provider_id);

  const listingLoc = (typeof listing.lat === 'number' && typeof listing.lng === 'number')
    ? { lat: listing.lat, lng: listing.lng }
    : null;

  const checkExisting = db.prepare(`
    SELECT id FROM notifications
    WHERE user_id = ? AND related_listing_id = ? AND type = ?
    LIMIT 1
  `);
  const insertNotif = db.prepare(`
    INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `);

  const notifType = urgency.level === 'High Urgency' ? 'URGENT_LISTING' : 'NEW_MATCH_LISTING';
  const title = urgency.level === 'High Urgency'
    ? `High Urgency: ${listing.title} (${urgency.time_label} left)`
    : `${listing.listing_type === 'donate' ? 'Donation Available' : 'New Surplus Meal'}: ${listing.title}`;

  let sent = 0;
  for (const user of recipients) {
    if (listingLoc && typeof user.lat === 'number' && typeof user.lng === 'number') {
      const dist = haversineKm(listingLoc, { lat: user.lat, lng: user.lng });
      if (dist !== null && dist > 12) continue;
    }

    if (checkExisting.get(user.id, listing.id, notifType)) continue;

    const message = `${listing.available_servings} servings at ${listing.pickup_address} (${
      listing.price_per_serving === 0 ? 'Free' : `₹${listing.price_per_serving}/serving`
    }). Deadline in ${urgency.time_label}.`;
    insertNotif.run(user.id, notifType, title, message, listing.id, now);
    sent += 1;
  }

  // Warn provider if listing is approaching expiry (<= 60 minutes)
  if (urgency.level === 'High Urgency') {
    if (!checkExisting.get(listing.provider_id, listing.id, 'PROVIDER_EXPIRY_WARNING')) {
      insertNotif.run(
        listing.provider_id,
        'PROVIDER_EXPIRY_WARNING',
        `Expiring Soon: ${listing.title}`,
        `${listing.available_servings} serving(s) remain unsold with ${urgency.time_label} left before deadline.`,
        listing.id,
        now
      );
      sent += 1;
    }
  }

  logAiActivity(
    db,
    'Intelligent Alert Agent',
    'CLASSIFY_LISTING_URGENCY',
    listing.provider_id,
    `listingId=${listing.id}, level=${urgency.level}`,
    `alertsDispatched=${sent}`,
    Date.now() - started
  );

  return sent;
}

/**
 * Scans active listings and open reservations to dispatch:
 * 1) High-urgency alerts to nearby consumers/NGOs & provider expiry warnings
 * 2) Approaching pickup deadline reminders to consumers with open reservations
 */
function scanAndDispatchUrgentAlerts(db, actorId = null) {
  const started = Date.now();
  const now = started;
  const urgentThreshold = now + 60 * 60 * 1000;

  const urgentListings = db.prepare(`
    SELECT * FROM food_listings
    WHERE safe_until > ? AND safe_until <= ?
      AND available_servings > 0
      AND status IN ('Available', 'Partially Reserved', 'Reserved', 'Confirmed')
  `).all(now, urgentThreshold);

  let totalAlerts = 0;
  for (const listing of urgentListings) {
    totalAlerts += dispatchAlertsForListing(db, listing);
  }

  // Warn consumers whose reserved pickup deadline is <= 45 minutes away
  const pickupThreshold = now + 45 * 60 * 1000;
  const approachingReservations = db.prepare(`
    SELECT r.id, r.consumer_id, r.listing_id, f.title, f.safe_until, f.pickup_address
    FROM reservations r
    JOIN food_listings f ON f.id = r.listing_id
    WHERE f.safe_until > ? AND f.safe_until <= ?
      AND r.status IN ('Pending', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup')
  `).all(now, pickupThreshold);

  const checkResNotif = db.prepare(`
    SELECT id FROM notifications
    WHERE user_id = ? AND related_listing_id = ? AND type = 'RESERVATION_DEADLINE_WARNING'
    LIMIT 1
  `);
  const insertNotif = db.prepare(`
    INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
    VALUES (?, 'RESERVATION_DEADLINE_WARNING', ?, ?, ?, 0, ?)
  `);

  for (const r of approachingReservations) {
    if (checkResNotif.get(r.consumer_id, r.listing_id)) continue;
    const minsLeft = Math.max(1, Math.floor((r.safe_until - now) / 60000));
    insertNotif.run(
      r.consumer_id,
      `Pickup Deadline Approaching: ${r.title}`,
      `Collect your reservation from ${r.pickup_address} within ${minsLeft} minutes before expiry.`,
      r.listing_id,
      now
    );
    totalAlerts += 1;
  }

  logAiActivity(
    db,
    'Intelligent Alert Agent',
    'SCAN_URGENCY_AND_DEADLINES',
    actorId,
    `urgentListings=${urgentListings.length}, approachingRes=${approachingReservations.length}`,
    `alertsDispatched=${totalAlerts}`,
    Date.now() - started
  );

  return {
    agent: 'Food Urgency & Alert Agent',
    urgent_listings_count: urgentListings.length,
    approaching_pickups_count: approachingReservations.length,
    alerts_dispatched: totalAlerts,
    safety_disclaimer: SAFETY_DISCLAIMER
  };
}

module.exports = {
  SAFETY_DISCLAIMER,
  classifyUrgency,
  dispatchAlertsForListing,
  scanAndDispatchUrgentAlerts
};
