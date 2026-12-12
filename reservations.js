'use strict';

const config = require('../config');
const { requireAuth, requireRole } = require('../middleware/auth');
const { HttpError, readJsonBody, sendJson } = require('../middleware/http');
const { cleanText, haversineKm, parseWeightKg, getMealWindow } = require('../utils/validation');
const { withTransaction, logAudit, syncExpiredRecords } = require('../db/database');
const { generateOtp, buildVerificationToken } = require('../utils/qr');
const { ACTIVE_LISTING_STATUSES, computeListingStatus } = require('./listings');

const OPEN_RES_STATUSES = ['Pending', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup'];

function formatReservation(row, currentUserId) {
  const showSecret = currentUserId === row.consumer_id;
  return {
    id: row.id,
    listing_id: row.listing_id,
    listing_title: row.listing_title,
    listing_category: row.listing_category,
    pickup_address: row.pickup_address,
    safe_until: row.safe_until,
    provider_id: row.provider_id,
    provider_org: row.provider_org || row.provider_name,
    provider_phone: row.provider_phone || '',
    consumer_id: row.consumer_id,
    consumer_name: row.consumer_name,
    consumer_phone: row.consumer_phone || '',
    quantity: row.quantity,
    fulfillment_mode: row.fulfillment_mode,
    delivery_address: row.delivery_address,
    distance_km: row.distance_km,
    food_total: row.food_total,
    delivery_fee: row.delivery_fee,
    total_amount: row.total_amount,
    status: row.status,
    verification_code: showSecret ? row.verification_code : null,
    qr_payload: showSecret ? buildVerificationToken('res', row.id, row.verification_code) : null,
    notes: row.notes || '',
    rejection_reason: row.rejection_reason || '',
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

async function listReservations(req, res, db, currentUser) {
  requireAuth(currentUser);
  syncExpiredRecords(db);

  let where = '';
  const params = [];
  if (currentUser.role === 'consumer') {
    where = 'WHERE r.consumer_id = ?';
    params.push(currentUser.id);
  } else if (currentUser.role === 'provider') {
    where = 'WHERE f.provider_id = ?';
    params.push(currentUser.id);
  } else if (currentUser.role !== 'admin') {
    throw new HttpError(403, 'Reservations view is available for consumers, providers, and administrators.');
  }

  const rows = db.prepare(`
    SELECT r.*,
      f.title AS listing_title, f.category AS listing_category, f.pickup_address, f.safe_until, f.provider_id,
      p.name AS provider_name, p.organization_name AS provider_org, p.phone AS provider_phone,
      c.name AS consumer_name, c.phone AS consumer_phone
    FROM reservations r
    JOIN food_listings f ON f.id = r.listing_id
    JOIN users p ON p.id = f.provider_id
    JOIN users c ON c.id = r.consumer_id
    ${where}
    ORDER BY r.created_at DESC
  `).all(...params);

  sendJson(res, 200, {
    reservations: rows.map((r) => formatReservation(r, currentUser.id))
  });
}

async function createReservation(req, res, db, currentUser) {
  requireRole(currentUser, ['consumer']);
  syncExpiredRecords(db);

  const body = await readJsonBody(req);
  const listingId = Number(body.listing_id);
  const quantity = Number(body.quantity);
  const fulfillmentMode = body.fulfillment_mode === 'Delivery' ? 'Delivery' : 'Self-pickup';
  const deliveryAddress = cleanText(body.delivery_address, 200);
  const notes = cleanText(body.notes, 200);

  if (!Number.isInteger(listingId) || listingId <= 0) {
    throw new HttpError(400, 'Invalid listing_id.');
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > config.FAIR_ORDER_LIMIT) {
    throw new HttpError(400, `Quantity must be a whole number between 1 and ${config.FAIR_ORDER_LIMIT}.`);
  }
  if (fulfillmentMode === 'Delivery' && deliveryAddress.length < 6) {
    throw new HttpError(400, 'Please enter a valid delivery address.');
  }

  const now = Date.now();
  const reservationId = withTransaction(db, () => {
    const listing = db.prepare(`SELECT * FROM food_listings WHERE id = ?`).get(listingId);
    if (!listing) throw new HttpError(404, 'Food listing not found.');
    if (listing.listing_type !== 'sell') {
      throw new HttpError(400, 'Free donation listings must be claimed through the NGO donation workflow.');
    }
    if (listing.safe_until <= now || listing.status === 'Expired') {
      throw new HttpError(409, 'This listing has expired and cannot be reserved.');
    }
    if (!ACTIVE_LISTING_STATUSES.includes(listing.status)) {
      throw new HttpError(409, `Listing is currently ${listing.status} and cannot be reserved.`);
    }
    if (listing.available_servings < quantity) {
      throw new HttpError(409, `Only ${listing.available_servings} servings remain available.`);
    }
    if (fulfillmentMode === 'Self-pickup' && !listing.pickup_available) {
      throw new HttpError(400, 'Self-pickup is not enabled for this listing.');
    }
    if (fulfillmentMode === 'Delivery' && !listing.delivery_available) {
      throw new HttpError(400, 'Delivery is not enabled for this listing.');
    }

    const remaining = listing.available_servings - quantity;
    const nextListingStatus = computeListingStatus(remaining, listing.total_servings, listing.safe_until, listing.status, now);
    db.prepare(`
      UPDATE food_listings
      SET available_servings = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(remaining, nextListingStatus, now, listingId);

    let distanceKm = null;
    if (
      typeof currentUser.lat === 'number' && typeof currentUser.lng === 'number' &&
      typeof listing.lat === 'number' && typeof listing.lng === 'number'
    ) {
      distanceKm = haversineKm({ lat: currentUser.lat, lng: currentUser.lng }, { lat: listing.lat, lng: listing.lng });
    }

    const foodTotal = Math.round(listing.price_per_serving * quantity * 100) / 100;
    const deliveryFee = fulfillmentMode === 'Delivery'
      ? Math.round((config.DELIVERY_BASE_INR + config.DELIVERY_PER_KM_INR * (distanceKm ?? 2)) * 100) / 100
      : 0;
    const totalAmount = Math.round((foodTotal + deliveryFee) * 100) / 100;
    const otp = generateOtp();

    const ins = db.prepare(`
      INSERT INTO reservations (
        listing_id, consumer_id, quantity, fulfillment_mode, delivery_address,
        distance_km, food_total, delivery_fee, total_amount, status,
        verification_code, notes, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, 0, ?, ?)
    `).run(
      listingId,
      currentUser.id,
      quantity,
      fulfillmentMode,
      fulfillmentMode === 'Delivery' ? deliveryAddress : '',
      distanceKm,
      foodTotal,
      deliveryFee,
      totalAmount,
      otp,
      notes,
      now,
      now
    );

    const newResId = Number(ins.lastInsertRowid);

    db.prepare(`
      INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
      VALUES (?, 'RESERVATION_NEW', ?, ?, ?, 0, ?)
    `).run(
      listing.provider_id,
      `New Reservation: ${listing.title}`,
      `${currentUser.name} requested ${quantity} serving(s) (${fulfillmentMode}). Confirm in your Provider Dashboard.`,
      listingId,
      now
    );

    logAudit(db, currentUser.id, 'RESERVATION_CREATED', 'reservation', newResId, {
      listing_id: listingId,
      quantity,
      remaining_after: remaining
    });

    return newResId;
  });

  const row = db.prepare(`
    SELECT r.*,
      f.title AS listing_title, f.category AS listing_category, f.pickup_address, f.safe_until, f.provider_id,
      p.name AS provider_name, p.organization_name AS provider_org, p.phone AS provider_phone,
      c.name AS consumer_name, c.phone AS consumer_phone
    FROM reservations r
    JOIN food_listings f ON f.id = r.listing_id
    JOIN users p ON p.id = f.provider_id
    JOIN users c ON c.id = r.consumer_id
    WHERE r.id = ?
  `).get(reservationId);

  sendJson(res, 201, { reservation: formatReservation(row, currentUser.id) });
}

async function updateReservationStatus(req, res, db, currentUser, _query, id) {
  requireAuth(currentUser);
  syncExpiredRecords(db);

  const reservationId = Number(id);
  const body = await readJsonBody(req);
  let targetStatus = cleanText(body.status, 30);
  if (targetStatus === 'Ready for Pickup') targetStatus = 'Ready for Collection';

  const reason = cleanText(body.reason, 200);
  const verificationInput = cleanText(body.verification_code, 80);
  const verificationMethod = body.verification_method === 'QR' ? 'QR' : 'OTP';
  const now = Date.now();

  const validTargets = ['Confirmed', 'Ready for Collection', 'Collected', 'Cancelled', 'Rejected'];
  if (!validTargets.includes(targetStatus)) {
    throw new HttpError(400, `Invalid status transition target: ${targetStatus}`);
  }

  withTransaction(db, () => {
    const resRow = db.prepare(`
      SELECT r.*, f.provider_id, f.title AS listing_title, f.safe_until, f.quantity_text,
             f.total_servings, f.available_servings, f.price_per_serving, f.prepared_at, f.status AS listing_status
      FROM reservations r
      JOIN food_listings f ON f.id = r.listing_id
      WHERE r.id = ?
    `).get(reservationId);

    if (!resRow) throw new HttpError(404, 'Reservation not found.');

    const isProviderOwner = currentUser.role === 'provider' && resRow.provider_id === currentUser.id;
    const isConsumerOwner = currentUser.role === 'consumer' && resRow.consumer_id === currentUser.id;
    const isAdmin = currentUser.role === 'admin';

    if (resRow.status === 'Expired' || resRow.safe_until <= now) {
      throw new HttpError(409, 'This reservation has expired and cannot be updated.');
    }
    if (['Collected', 'Cancelled', 'Rejected'].includes(resRow.status)) {
      throw new HttpError(409, `Reservation is already ${resRow.status}.`);
    }

    if (targetStatus === 'Cancelled') {
      if (!isConsumerOwner && !isAdmin) {
        throw new HttpError(403, 'Only the consumer or an admin can cancel this reservation.');
      }
      if (!['Pending', 'Reserved', 'Confirmed'].includes(resRow.status)) {
        throw new HttpError(409, 'Cannot cancel once food is already Ready for Collection.');
      }
      const restored = Math.min(resRow.total_servings, resRow.available_servings + resRow.quantity);
      const nextListingStatus = computeListingStatus(restored, resRow.total_servings, resRow.safe_until, 'Available', now);
      db.prepare(`UPDATE reservations SET status = 'Cancelled', rejection_reason = ?, updated_at = ? WHERE id = ?`)
        .run(reason || 'Cancelled by consumer', now, reservationId);
      db.prepare(`UPDATE food_listings SET available_servings = ?, status = ?, updated_at = ? WHERE id = ?`)
        .run(restored, nextListingStatus, now, resRow.listing_id);

      db.prepare(`
        INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
        VALUES (?, 'RESERVATION_CANCELLED', ?, ?, ?, 0, ?)
      `).run(
        resRow.provider_id,
        `Reservation Cancelled: ${resRow.listing_title}`,
        `${resRow.quantity} serving(s) were released back to available inventory.`,
        resRow.listing_id,
        now
      );
      logAudit(db, currentUser.id, 'RESERVATION_CANCELLED', 'reservation', reservationId, { restored_servings: resRow.quantity });
      return;
    }

    if (!isProviderOwner && !isAdmin) {
      throw new HttpError(403, 'Only the listing provider or an admin can perform this status update.');
    }

    if (targetStatus === 'Rejected') {
      if (!['Pending', 'Reserved', 'Confirmed'].includes(resRow.status)) {
        throw new HttpError(409, 'Only Pending or Confirmed orders can be rejected.');
      }
      const restored = Math.min(resRow.total_servings, resRow.available_servings + resRow.quantity);
      const nextListingStatus = computeListingStatus(restored, resRow.total_servings, resRow.safe_until, 'Available', now);
      db.prepare(`UPDATE reservations SET status = 'Rejected', rejection_reason = ?, updated_at = ? WHERE id = ?`)
        .run(reason || 'Rejected by provider', now, reservationId);
      db.prepare(`UPDATE food_listings SET available_servings = ?, status = ?, updated_at = ? WHERE id = ?`)
        .run(restored, nextListingStatus, now, resRow.listing_id);

      db.prepare(`
        INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
        VALUES (?, 'RESERVATION_REJECTED', ?, ?, ?, 0, ?)
      `).run(
        resRow.consumer_id,
        `Reservation Declined: ${resRow.listing_title}`,
        reason || 'The provider could not fulfill this reservation.',
        resRow.listing_id,
        now
      );
      logAudit(db, currentUser.id, 'RESERVATION_REJECTED', 'reservation', reservationId, { reason });
      return;
    }

    if (targetStatus === 'Confirmed') {
      if (!['Pending', 'Reserved'].includes(resRow.status)) {
        throw new HttpError(409, 'Only Pending orders can be confirmed.');
      }
      db.prepare(`UPDATE reservations SET status = 'Confirmed', updated_at = ? WHERE id = ?`)
        .run(now, reservationId);
      db.prepare(`
        INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
        VALUES (?, 'RESERVATION_CONFIRMED', ?, ?, ?, 0, ?)
      `).run(
        resRow.consumer_id,
        `Confirmed: ${resRow.listing_title}`,
        'Your reservation is confirmed. Present your collection OTP/QR pass at pickup.',
        resRow.listing_id,
        now
      );
      logAudit(db, currentUser.id, 'RESERVATION_CONFIRMED', 'reservation', reservationId, {});
      return;
    }

    if (targetStatus === 'Ready for Collection') {
      if (!['Pending', 'Reserved', 'Confirmed'].includes(resRow.status)) {
        throw new HttpError(409, 'Order must be Pending or Confirmed before Ready for Collection.');
      }
      db.prepare(`UPDATE reservations SET status = 'Ready for Collection', updated_at = ? WHERE id = ?`)
        .run(now, reservationId);
      db.prepare(`
        INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
        VALUES (?, 'RESERVATION_READY', ?, ?, ?, 0, ?)
      `).run(
        resRow.consumer_id,
        `Ready for Collection: ${resRow.listing_title}`,
        'Your meal is packed and ready. Share your 6-digit OTP or QR token with the provider.',
        resRow.listing_id,
        now
      );
      logAudit(db, currentUser.id, 'RESERVATION_READY', 'reservation', reservationId, {});
      return;
    }

    if (targetStatus === 'Collected') {
      if (!['Confirmed', 'Ready for Collection', 'Ready for Pickup'].includes(resRow.status)) {
        throw new HttpError(409, 'Order must be Confirmed or Ready for Collection before collection verification.');
      }
      const existingCol = db.prepare(`SELECT id FROM collections WHERE reservation_id = ?`).get(reservationId);
      if (existingCol) {
        throw new HttpError(409, 'Collection has already been verified for this reservation.');
      }
      const expectedQr = buildVerificationToken('res', resRow.id, resRow.verification_code);
      if (verificationInput !== resRow.verification_code && verificationInput !== expectedQr) {
        throw new HttpError(400, 'Invalid collection verification OTP or QR code.');
      }

      db.prepare(`UPDATE reservations SET status = 'Collected', updated_at = ? WHERE id = ?`)
        .run(now, reservationId);

      const pendingOthers = db.prepare(`
        SELECT COUNT(*) AS cnt FROM reservations
        WHERE listing_id = ? AND id != ? AND status IN ('Pending', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup')
      `).get(resRow.listing_id, reservationId).cnt;
      if (resRow.available_servings === 0 && pendingOthers === 0) {
        db.prepare(`UPDATE food_listings SET status = 'Completed', updated_at = ? WHERE id = ?`)
          .run(now, resRow.listing_id);
      }

      const colIns = db.prepare(`
        INSERT INTO collections (
          transaction_type, reservation_id, donation_id, listing_id,
          provider_id, collector_id, servings_collected, verification_method, verified_at, verified_by
        ) VALUES ('reservation', ?, NULL, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        reservationId,
        resRow.listing_id,
        resRow.provider_id,
        resRow.consumer_id,
        resRow.quantity,
        verificationMethod,
        now,
        currentUser.id
      );
      const collectionId = Number(colIns.lastInsertRowid);

      const totalKg = parseWeightKg(resRow.quantity_text, resRow.total_servings);
      const kgPerServing = totalKg / Math.max(1, resRow.total_servings);
      const kgSaved = Math.round(kgPerServing * resRow.quantity * 100) / 100;
      const co2Avoided = Math.round(kgSaved * 2.5 * 100) / 100;
      const savingsInr = Math.max(0, Math.round((100 - resRow.price_per_serving) * resRow.quantity * 100) / 100);

      db.prepare(`
        INSERT INTO impact_records (
          collection_id, listing_id, provider_id, collector_id, collector_role,
          meals_rescued, estimated_kg_saved, estimated_co2_kg_avoided, savings_inr, methodology_note, recorded_at
        ) VALUES (?, ?, ?, ?, 'consumer', ?, ?, ?, ?, ?, ?)
      `).run(
        collectionId,
        resRow.listing_id,
        resRow.provider_id,
        resRow.consumer_id,
        resRow.quantity,
        kgSaved,
        co2Avoided,
        savingsInr,
        'Verified OTP/QR collection; weight proportional to listing kg or 0.35 kg/serving; 2.5 kg CO2e/kg waste prevented.',
        now
      );

      const existingHist = db.prepare(`SELECT id, collected_servings FROM provider_history WHERE listing_id = ? LIMIT 1`).get(resRow.listing_id);
      if (existingHist) {
        db.prepare(`UPDATE provider_history SET collected_servings = collected_servings + ? WHERE id = ?`)
          .run(resRow.quantity, existingHist.id);
      } else {
        const dt = new Date(resRow.prepared_at);
        db.prepare(`
          INSERT INTO provider_history (
            provider_id, listing_id, day_of_week, meal_window,
            listed_servings, collected_servings, expired_servings, recorded_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
        `).run(
          resRow.provider_id,
          resRow.listing_id,
          dt.getDay(),
          getMealWindow(resRow.prepared_at),
          resRow.total_servings,
          resRow.quantity,
          now
        );
      }

      db.prepare(`
        INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
        VALUES (?, 'COLLECTION_VERIFIED', ?, ?, ?, 0, ?)
      `).run(
        resRow.consumer_id,
        `Meal Collected: ${resRow.listing_title}`,
        `Collection verified (${resRow.quantity} serving(s)). Thank you for rescuing surplus food!`,
        resRow.listing_id,
        now
      );

      logAudit(db, currentUser.id, 'COLLECTION_VERIFIED', 'collection', collectionId, {
        reservation_id: reservationId,
        meals_rescued: resRow.quantity,
        method: verificationMethod
      });
    }
  });

  const updated = db.prepare(`
    SELECT r.*,
      f.title AS listing_title, f.category AS listing_category, f.pickup_address, f.safe_until, f.provider_id,
      p.name AS provider_name, p.organization_name AS provider_org, p.phone AS provider_phone,
      c.name AS consumer_name, c.phone AS consumer_phone
    FROM reservations r
    JOIN food_listings f ON f.id = r.listing_id
    JOIN users p ON p.id = f.provider_id
    JOIN users c ON c.id = r.consumer_id
    WHERE r.id = ?
  `).get(reservationId);

  sendJson(res, 200, { reservation: formatReservation(updated, currentUser.id) });
}

module.exports = {
  OPEN_RES_STATUSES,
  listReservations,
  createReservation,
  updateReservationStatus
};
