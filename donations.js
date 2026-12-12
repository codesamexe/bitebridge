'use strict';

const { requireAuth, requireRole } = require('../middleware/auth');
const { HttpError, readJsonBody, sendJson } = require('../middleware/http');
const { cleanText, parseWeightKg, getMealWindow } = require('../utils/validation');
const { withTransaction, logAudit, syncExpiredRecords } = require('../db/database');
const { classifyUrgency } = require('../agents/urgencyAlert');
const { buildVerificationToken } = require('../utils/qr');

function formatDonation(row, currentUser) {
  const showSecret = currentUser && (currentUser.id === row.ngo_id || currentUser.role === 'admin');
  return {
    id: row.id,
    listing_id: row.listing_id,
    title: row.title,
    description: row.description,
    category: row.category,
    quantity_text: row.quantity_text,
    servings: row.servings,
    pickup_address: row.pickup_address,
    prepared_at: row.prepared_at,
    safe_until: row.safe_until,
    urgency: classifyUrgency(row.safe_until, row.servings),
    provider_id: row.provider_id,
    provider_org: row.provider_org || row.provider_name,
    provider_phone: row.provider_phone || '',
    ngo_id: row.ngo_id,
    ngo_org: row.ngo_org || row.ngo_name || '',
    status: row.status,
    verification_code: showSecret ? row.verification_code : null,
    qr_payload: showSecret ? buildVerificationToken('don', row.id, row.verification_code) : null,
    rejection_reason: row.rejection_reason || '',
    notes: row.notes || '',
    is_demo: Boolean(row.is_demo),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

async function listDonations(req, res, db, currentUser) {
  requireAuth(currentUser);
  syncExpiredRecords(db);

  let where = '';
  const params = [];
  if (currentUser.role === 'provider') {
    where = 'WHERE d.provider_id = ?';
    params.push(currentUser.id);
  } else if (currentUser.role === 'ngo') {
    where = "WHERE (d.status = 'Available' OR d.ngo_id = ?)";
    params.push(currentUser.id);
  } else if (currentUser.role !== 'admin') {
    throw new HttpError(403, 'Donation operations are restricted to NGOs, providers, and administrators.');
  }

  const rows = db.prepare(`
    SELECT d.*,
      f.title, f.description, f.category, f.quantity_text, f.pickup_address, f.prepared_at, f.safe_until,
      p.name AS provider_name, p.organization_name AS provider_org, p.phone AS provider_phone,
      n.name AS ngo_name, n.organization_name AS ngo_org
    FROM donations d
    JOIN food_listings f ON f.id = d.listing_id
    JOIN users p ON p.id = d.provider_id
    LEFT JOIN users n ON n.id = d.ngo_id
    ${where}
    ORDER BY d.created_at DESC
  `).all(...params);

  sendJson(res, 200, {
    donations: rows.map((r) => formatDonation(r, currentUser))
  });
}

async function acceptDonation(req, res, db, currentUser, _query, id) {
  requireRole(currentUser, ['ngo']);
  if (!currentUser.is_verified) {
    throw new HttpError(403, 'Your NGO organization must be verified by an administrator before claiming donations.');
  }
  syncExpiredRecords(db);

  const donationId = Number(id);
  const body = await readJsonBody(req);
  const notes = cleanText(body.notes, 200);
  const now = Date.now();

  withTransaction(db, () => {
    const don = db.prepare(`
      SELECT d.*, f.safe_until, f.title
      FROM donations d JOIN food_listings f ON f.id = d.listing_id
      WHERE d.id = ?
    `).get(donationId);

    if (!don) throw new HttpError(404, 'Donation not found.');
    if (don.safe_until <= now || don.status === 'Expired') {
      throw new HttpError(409, 'This donation listing has expired.');
    }
    if (don.status !== 'Available') {
      throw new HttpError(409, `Donation is already ${don.status}.`);
    }

    db.prepare(`
      UPDATE donations
      SET ngo_id = ?, status = 'Confirmed', notes = ?, updated_at = ?
      WHERE id = ?
    `).run(currentUser.id, notes, now, donationId);

    db.prepare(`
      UPDATE food_listings
      SET status = 'Fully Reserved', available_servings = 0, updated_at = ?
      WHERE id = ?
    `).run(now, don.listing_id);

    db.prepare(`
      INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
      VALUES (?, 'DONATION_ACCEPTED', ?, ?, ?, 0, ?)
    `).run(
      don.provider_id,
      `NGO Accepted Donation: ${don.title}`,
      `${currentUser.organization_name || currentUser.name} accepted ${don.servings} servings.`,
      don.listing_id,
      now
    );

    logAudit(db, currentUser.id, 'DONATION_ACCEPTED', 'donation', donationId, { ngo_id: currentUser.id });
  });

  const updated = db.prepare(`
    SELECT d.*,
      f.title, f.description, f.category, f.quantity_text, f.pickup_address, f.prepared_at, f.safe_until,
      p.name AS provider_name, p.organization_name AS provider_org, p.phone AS provider_phone,
      n.name AS ngo_name, n.organization_name AS ngo_org
    FROM donations d
    JOIN food_listings f ON f.id = d.listing_id
    JOIN users p ON p.id = d.provider_id
    LEFT JOIN users n ON n.id = d.ngo_id
    WHERE d.id = ?
  `).get(donationId);

  sendJson(res, 200, { donation: formatDonation(updated, currentUser) });
}

async function rejectDonation(req, res, db, currentUser, _query, id) {
  requireRole(currentUser, ['ngo', 'provider', 'admin']);
  syncExpiredRecords(db);

  const donationId = Number(id);
  const body = await readJsonBody(req);
  const reason = cleanText(body.reason, 200) || 'Declined';
  const now = Date.now();

  withTransaction(db, () => {
    const don = db.prepare(`
      SELECT d.*, f.title, f.safe_until
      FROM donations d JOIN food_listings f ON f.id = d.listing_id
      WHERE d.id = ?
    `).get(donationId);
    if (!don) throw new HttpError(404, 'Donation not found.');

    if (currentUser.role === 'ngo') {
      if (don.ngo_id && don.ngo_id !== currentUser.id) {
        throw new HttpError(403, 'Cannot reject a donation assigned to another NGO.');
      }
      if (don.ngo_id === currentUser.id && ['Confirmed', 'Ready for Collection', 'Ready for Pickup'].includes(don.status)) {
        const nextStatus = don.safe_until > now ? 'Available' : 'Expired';
        db.prepare(`UPDATE donations SET ngo_id = NULL, status = ?, rejection_reason = ?, updated_at = ? WHERE id = ?`)
          .run(nextStatus, reason, now, donationId);
        db.prepare(`UPDATE food_listings SET status = ?, available_servings = ?, updated_at = ? WHERE id = ?`)
          .run(nextStatus, don.servings, now, don.listing_id);
        logAudit(db, currentUser.id, 'DONATION_RELEASED', 'donation', donationId, { reason });
      } else {
        db.prepare(`UPDATE donations SET rejection_reason = ?, updated_at = ? WHERE id = ?`)
          .run(`Declined by ${currentUser.organization_name || currentUser.name}: ${reason}`, now, donationId);
        logAudit(db, currentUser.id, 'DONATION_DECLINED_BY_NGO', 'donation', donationId, { reason });
      }
      return;
    }

    if (currentUser.role === 'provider' && don.provider_id !== currentUser.id) {
      throw new HttpError(403, 'Only the listing provider can reject this donation.');
    }

    db.prepare(`UPDATE donations SET status = 'Rejected', rejection_reason = ?, updated_at = ? WHERE id = ?`)
      .run(reason, now, donationId);
    db.prepare(`UPDATE food_listings SET status = 'Cancelled', updated_at = ? WHERE id = ?`)
      .run(now, don.listing_id);
    if (don.ngo_id) {
      db.prepare(`
        INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
        VALUES (?, 'DONATION_REJECTED', ?, ?, ?, 0, ?)
      `).run(don.ngo_id, `Donation Cancelled: ${don.title}`, reason, don.listing_id, now);
    }
    logAudit(db, currentUser.id, 'DONATION_REJECTED', 'donation', donationId, { reason });
  });

  const updated = db.prepare(`
    SELECT d.*,
      f.title, f.description, f.category, f.quantity_text, f.pickup_address, f.prepared_at, f.safe_until,
      p.name AS provider_name, p.organization_name AS provider_org, p.phone AS provider_phone,
      n.name AS ngo_name, n.organization_name AS ngo_org
    FROM donations d
    JOIN food_listings f ON f.id = d.listing_id
    JOIN users p ON p.id = d.provider_id
    LEFT JOIN users n ON n.id = d.ngo_id
    WHERE d.id = ?
  `).get(donationId);

  sendJson(res, 200, { donation: formatDonation(updated, currentUser) });
}

async function updateDonationStatus(req, res, db, currentUser, _query, id) {
  requireRole(currentUser, ['provider', 'ngo', 'admin']);
  syncExpiredRecords(db);

  const donationId = Number(id);
  const body = await readJsonBody(req);
  let targetStatus = cleanText(body.status, 30);
  if (targetStatus === 'Ready for Pickup') targetStatus = 'Ready for Collection';
  const verificationInput = cleanText(body.verification_code, 80);
  const verificationMethod = body.verification_method === 'QR' ? 'QR' : 'OTP';
  const now = Date.now();

  if (!['Ready for Collection', 'Collected'].includes(targetStatus)) {
    throw new HttpError(400, 'Donation status can transition to Ready for Collection or Collected.');
  }

  withTransaction(db, () => {
    const don = db.prepare(`
      SELECT d.*, f.title, f.safe_until, f.quantity_text, f.total_servings, f.prepared_at
      FROM donations d JOIN food_listings f ON f.id = d.listing_id
      WHERE d.id = ?
    `).get(donationId);

    if (!don) throw new HttpError(404, 'Donation not found.');
    if (don.safe_until <= now || don.status === 'Expired') {
      throw new HttpError(409, 'This donation has expired.');
    }

    const isProvider = currentUser.role === 'provider' && don.provider_id === currentUser.id;
    const isAssignedNgo = currentUser.role === 'ngo' && don.ngo_id === currentUser.id;
    const isAdmin = currentUser.role === 'admin';

    if (targetStatus === 'Ready for Collection') {
      if (!isProvider && !isAdmin) {
        throw new HttpError(403, 'Only the provider or admin can mark a donation Ready for Collection.');
      }
      if (don.status !== 'Confirmed') {
        throw new HttpError(409, 'An NGO must confirm the donation first.');
      }
      db.prepare(`UPDATE donations SET status = 'Ready for Collection', updated_at = ? WHERE id = ?`).run(now, donationId);
      if (don.ngo_id) {
        db.prepare(`
          INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
          VALUES (?, 'DONATION_READY', ?, ?, ?, 0, ?)
        `).run(
          don.ngo_id,
          `Donation Ready: ${don.title}`,
          'Surplus donation is packed and ready for NGO pickup.',
          don.listing_id,
          now
        );
      }
      logAudit(db, currentUser.id, 'DONATION_READY', 'donation', donationId, {});
      return;
    }

    if (targetStatus === 'Collected') {
      if (!isProvider && !isAssignedNgo && !isAdmin) {
        throw new HttpError(403, 'Only the provider, assigned NGO, or admin can verify collection.');
      }
      if (!['Confirmed', 'Ready for Collection', 'Ready for Pickup'].includes(don.status)) {
        throw new HttpError(409, 'Donation must be Confirmed or Ready for Collection before collection.');
      }
      if (!don.ngo_id) {
        throw new HttpError(409, 'No NGO is assigned to this donation.');
      }
      const existingCol = db.prepare(`SELECT id FROM collections WHERE donation_id = ?`).get(donationId);
      if (existingCol) {
        throw new HttpError(409, 'Collection has already been verified for this donation.');
      }
      const expectedQr = buildVerificationToken('don', don.id, don.verification_code);
      if (verificationInput !== don.verification_code && verificationInput !== expectedQr) {
        throw new HttpError(400, 'Invalid collection verification OTP or QR code.');
      }

      db.prepare(`UPDATE donations SET status = 'Collected', updated_at = ? WHERE id = ?`).run(now, donationId);
      db.prepare(`UPDATE food_listings SET status = 'Completed', available_servings = 0, updated_at = ? WHERE id = ?`).run(now, don.listing_id);

      const colIns = db.prepare(`
        INSERT INTO collections (
          transaction_type, reservation_id, donation_id, listing_id,
          provider_id, collector_id, servings_collected, verification_method, verified_at, verified_by
        ) VALUES ('donation', NULL, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        donationId,
        don.listing_id,
        don.provider_id,
        don.ngo_id,
        don.servings,
        verificationMethod,
        now,
        currentUser.id
      );
      const collectionId = Number(colIns.lastInsertRowid);

      const kgSaved = parseWeightKg(don.quantity_text, don.servings);
      const co2Avoided = Math.round(kgSaved * 2.5 * 100) / 100;
      const savingsInr = Math.round(don.servings * 100 * 100) / 100;

      db.prepare(`
        INSERT INTO impact_records (
          collection_id, listing_id, provider_id, collector_id, collector_role,
          meals_rescued, estimated_kg_saved, estimated_co2_kg_avoided, savings_inr, methodology_note, recorded_at
        ) VALUES (?, ?, ?, ?, 'ngo', ?, ?, ?, ?, ?, ?)
      `).run(
        collectionId,
        don.listing_id,
        don.provider_id,
        don.ngo_id,
        don.servings,
        kgSaved,
        co2Avoided,
        savingsInr,
        'Verified NGO donation collection; weight parsed from kg or 0.35 kg/serving; 2.5 kg CO2e/kg waste prevented.',
        now
      );

      const dt = new Date(don.prepared_at);
      db.prepare(`
        INSERT INTO provider_history (
          provider_id, listing_id, day_of_week, meal_window,
          listed_servings, collected_servings, expired_servings, recorded_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        don.provider_id,
        don.listing_id,
        dt.getDay(),
        getMealWindow(don.prepared_at),
        don.total_servings,
        don.servings,
        now
      );

      db.prepare(`
        INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
        VALUES (?, 'DONATION_COLLECTED', ?, ?, ?, 0, ?)
      `).run(
        don.ngo_id,
        `Donation Collected: ${don.title}`,
        `${don.servings} donated meals verified and added to Impact Analytics.`,
        don.listing_id,
        now
      );

      logAudit(db, currentUser.id, 'DONATION_COLLECTED', 'collection', collectionId, {
        donation_id: donationId,
        meals_rescued: don.servings
      });
    }
  });

  const updated = db.prepare(`
    SELECT d.*,
      f.title, f.description, f.category, f.quantity_text, f.pickup_address, f.prepared_at, f.safe_until,
      p.name AS provider_name, p.organization_name AS provider_org, p.phone AS provider_phone,
      n.name AS ngo_name, n.organization_name AS ngo_org
    FROM donations d
    JOIN food_listings f ON f.id = d.listing_id
    JOIN users p ON p.id = d.provider_id
    LEFT JOIN users n ON n.id = d.ngo_id
    WHERE d.id = ?
  `).get(donationId);

  sendJson(res, 200, { donation: formatDonation(updated, currentUser) });
}

module.exports = {
  listDonations,
  acceptDonation,
  rejectDonation,
  updateDonationStatus
};
