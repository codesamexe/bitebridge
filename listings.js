'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('../config');
const { requireRole } = require('../middleware/auth');
const { HttpError, readJsonBody, readMultipartImage, validateImageMagic, sendJson } = require('../middleware/http');
const { cleanText, parseOptionalCoord, parseWeightKg, safeJsonParse, haversineKm } = require('../utils/validation');
const { classifyUrgency, dispatchAlertsForListing } = require('../agents/urgencyAlert');
const { analyzeListingNutrition } = require('../agents/nutrilife');
const { withTransaction, logAudit, syncExpiredRecords } = require('../db/database');
const { generateOtp } = require('../utils/qr');

const ALLOWED_CATEGORIES = ['Veg', 'Non-Veg', 'Vegan', 'Bakery', 'Beverage', 'Other'];
const ACTIVE_LISTING_STATUSES = ['Available', 'Partially Reserved', 'Reserved', 'Confirmed'];

function computeListingStatus(availableServings, totalServings, safeUntil, currentStatus, now = Date.now()) {
  if (currentStatus === 'Cancelled' || currentStatus === 'Completed' || currentStatus === 'Collected') {
    return currentStatus === 'Collected' ? 'Completed' : currentStatus;
  }
  if (safeUntil <= now || currentStatus === 'Expired') return 'Expired';
  if (availableServings <= 0) return 'Fully Reserved';
  if (availableServings < totalServings) return 'Partially Reserved';
  return 'Available';
}

function enrichListing(row, userLoc = null, now = Date.now()) {
  const listingLoc = (typeof row.lat === 'number' && typeof row.lng === 'number')
    ? { lat: row.lat, lng: row.lng }
    : null;
  const distanceKm = userLoc && listingLoc ? haversineKm(userLoc, listingLoc) : null;
  const urgency = classifyUrgency(row.safe_until, row.available_servings, now);
  const nutrilife = analyzeListingNutrition(row);
  const effectiveStatus = urgency.level === 'Expired' ? 'Expired' : row.status;

  return {
    id: row.id,
    provider_id: row.provider_id,
    provider_name: row.provider_name,
    provider_org: row.provider_org || row.provider_name,
    listing_type: row.listing_type,
    title: row.title,
    description: row.description,
    category: row.category,
    dietary_tags: safeJsonParse(row.dietary_tags, []),
    ingredients: row.ingredients || null,
    allergens: safeJsonParse(row.allergens, null),
    nutrition_info: safeJsonParse(row.nutrition_info, null),
    quantity_text: row.quantity_text,
    total_servings: row.total_servings,
    available_servings: row.available_servings,
    estimated_weight_kg: row.estimated_weight_kg,
    price_per_serving: row.price_per_serving,
    prepared_at: row.prepared_at,
    safe_until: row.safe_until,
    pickup_address: row.pickup_address,
    lat: row.lat,
    lng: row.lng,
    pickup_available: Boolean(row.pickup_available),
    delivery_available: Boolean(row.delivery_available),
    image_url: row.image_url || '',
    status: effectiveStatus,
    is_demo: Boolean(row.is_demo),
    created_at: row.created_at,
    updated_at: row.updated_at,
    distance_km: distanceKm,
    urgency,
    nutrilife
  };
}

async function listListings(req, res, db, _user, query) {
  syncExpiredRecords(db);
  const now = Date.now();
  const q = cleanText(query.get('q'), 100).toLowerCase();
  const category = cleanText(query.get('category'), 30);
  const diet = cleanText(query.get('diet'), 30);
  const locationFilter = cleanText(query.get('location'), 80).toLowerCase();
  const type = cleanText(query.get('type'), 20);
  const urgencyFilter = cleanText(query.get('urgency'), 30);
  const providerId = query.get('providerId') ? Number(query.get('providerId')) : null;
  const availableOnly = query.get('availableOnly') !== 'false';
  const maxPrice = query.get('maxPrice') !== null && query.get('maxPrice') !== ''
    ? Number(query.get('maxPrice'))
    : Infinity;
  const maxKm = query.get('maxKm') !== null && query.get('maxKm') !== ''
    ? Number(query.get('maxKm'))
    : Infinity;
  const sort = cleanText(query.get('sort'), 20) || 'soon';
  const uLat = parseOptionalCoord(query.get('lat'), -90, 90);
  const uLng = parseOptionalCoord(query.get('lng'), -180, 180);
  const userLoc = (uLat !== null && !Number.isNaN(uLat) && uLng !== null && !Number.isNaN(uLng))
    ? { lat: uLat, lng: uLng }
    : null;

  const rows = db.prepare(`
    SELECT f.*, u.name AS provider_name, u.organization_name AS provider_org
    FROM food_listings f
    JOIN users u ON u.id = f.provider_id
    WHERE u.is_active = 1
    ORDER BY f.created_at DESC
  `).all();

  const items = rows.map((r) => enrichListing(r, userLoc, now)).filter((item) => {
    if (providerId && item.provider_id !== providerId) return false;
    if (type && item.listing_type !== type) return false;
    if (category && item.category.toLowerCase() !== category.toLowerCase()) return false;
    if (diet) {
      const hasTag = item.category.toLowerCase() === diet.toLowerCase() ||
        item.dietary_tags.some((t) => String(t).toLowerCase() === diet.toLowerCase());
      if (!hasTag) return false;
    }
    if (locationFilter && !item.pickup_address.toLowerCase().includes(locationFilter)) return false;
    if (Number.isFinite(maxPrice) && item.price_per_serving > maxPrice) return false;
    if (Number.isFinite(maxKm) && maxKm < 1e6 && (item.distance_km === null || item.distance_km > maxKm)) {
      return false;
    }
    if (urgencyFilter && item.urgency.level.toLowerCase() !== urgencyFilter.toLowerCase()) return false;
    if (availableOnly) {
      if (item.urgency.level === 'Expired' || item.available_servings <= 0) return false;
      if (!ACTIVE_LISTING_STATUSES.includes(item.status)) return false;
    }
    if (q) {
      const haystack = `${item.title} ${item.description} ${item.provider_org} ${item.pickup_address} ${item.ingredients || ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  if (sort === 'price') {
    items.sort((a, b) => a.price_per_serving - b.price_per_serving || a.safe_until - b.safe_until);
  } else if (sort === 'near') {
    items.sort((a, b) => {
      if (a.distance_km === null && b.distance_km === null) return a.safe_until - b.safe_until;
      if (a.distance_km === null) return 1;
      if (b.distance_km === null) return -1;
      return a.distance_km - b.distance_km || a.safe_until - b.safe_until;
    });
  } else if (sort === 'urgent') {
    items.sort((a, b) => a.urgency.priority_rank - b.urgency.priority_rank || a.safe_until - b.safe_until);
  } else {
    items.sort((a, b) => {
      const aExp = a.urgency.level === 'Expired' ? 1 : 0;
      const bExp = b.urgency.level === 'Expired' ? 1 : 0;
      return aExp - bExp || a.safe_until - b.safe_until;
    });
  }

  sendJson(res, 200, { listings: items });
}

async function getListing(req, res, db, _user, _query, id) {
  syncExpiredRecords(db);
  const row = db.prepare(`
    SELECT f.*, u.name AS provider_name, u.organization_name AS provider_org
    FROM food_listings f
    JOIN users u ON u.id = f.provider_id
    WHERE f.id = ?
  `).get(Number(id));
  if (!row) throw new HttpError(404, 'Listing not found.');
  sendJson(res, 200, { listing: enrichListing(row) });
}

async function createListing(req, res, db, currentUser) {
  requireRole(currentUser, ['provider', 'admin']);
  const body = await readJsonBody(req);
  const now = Date.now();

  const listingType = body.listing_type === 'donate' ? 'donate' : 'sell';
  const title = cleanText(body.title, 100);
  const description = cleanText(body.description, 500);
  const category = ALLOWED_CATEGORIES.includes(body.category) ? body.category : 'Veg';
  const quantityText = cleanText(body.quantity_text, 60);
  const totalServings = Number(body.total_servings);
  const pricePerServing = listingType === 'donate' ? 0 : Number(body.price_per_serving ?? 0);
  const preparedAt = Number(body.prepared_at);
  const safeUntil = Number(body.safe_until);
  const pickupAddress = cleanText(body.pickup_address || currentUser.address, 200);
  const lat = body.lat !== undefined ? parseOptionalCoord(body.lat, -90, 90) : currentUser.lat;
  const lng = body.lng !== undefined ? parseOptionalCoord(body.lng, -180, 180) : currentUser.lng;
  const pickupAvailable = body.pickup_available !== false;
  const deliveryAvailable = Boolean(body.delivery_available);
  const imageUrl = cleanText(body.image_url, 240);

  const dietaryTags = Array.isArray(body.dietary_tags)
    ? body.dietary_tags.map((t) => cleanText(t, 30)).filter(Boolean).slice(0, 8)
    : [category];
  const ingredients = cleanText(body.ingredients, 400);
  const allergens = Array.isArray(body.allergens)
    ? body.allergens.map((a) => cleanText(a, 40)).filter(Boolean).slice(0, 10)
    : null;
  let nutritionInfo = null;
  if (body.nutrition_info && typeof body.nutrition_info === 'object' && body.nutrition_info.verified === true) {
    nutritionInfo = {
      verified: true,
      calories_kcal: body.nutrition_info.calories_kcal != null ? Number(body.nutrition_info.calories_kcal) : null,
      protein_g: body.nutrition_info.protein_g != null ? Number(body.nutrition_info.protein_g) : null,
      carbs_g: body.nutrition_info.carbs_g != null ? Number(body.nutrition_info.carbs_g) : null,
      fat_g: body.nutrition_info.fat_g != null ? Number(body.nutrition_info.fat_g) : null
    };
  }

  if (title.length < 2) throw new HttpError(400, 'Food title is required (min 2 chars).');
  if (!quantityText) throw new HttpError(400, 'Quantity description is required (e.g., 5 kg).');
  if (!Number.isInteger(totalServings) || totalServings < 1 || totalServings > 2000) {
    throw new HttpError(400, 'Total servings must be a whole number between 1 and 2000.');
  }
  if (!Number.isFinite(pricePerServing) || pricePerServing < 0 || pricePerServing > 500) {
    throw new HttpError(400, 'Price per serving must be between ₹0 and ₹500.');
  }
  if (!Number.isFinite(preparedAt) || !Number.isFinite(safeUntil)) {
    throw new HttpError(400, 'Preparation time and collection deadline are required.');
  }
  if (preparedAt > now + 5 * 60 * 1000) {
    throw new HttpError(400, 'Preparation time cannot be in the future.');
  }
  if (safeUntil <= now) {
    throw new HttpError(400, 'Collection deadline must be in the future.');
  }
  if (safeUntil <= preparedAt) {
    throw new HttpError(400, 'Collection deadline must be after preparation time.');
  }
  if (safeUntil - preparedAt > 24 * 3600 * 1000) {
    throw new HttpError(400, 'Collection deadline cannot exceed 24 hours from preparation time.');
  }
  if (pickupAddress.length < 3) {
    throw new HttpError(400, 'Pickup address is required.');
  }
  if (!pickupAvailable && !deliveryAvailable) {
    throw new HttpError(400, 'Select at least one fulfillment option (pickup or delivery).');
  }
  if (Number.isNaN(lat) || Number.isNaN(lng)) {
    throw new HttpError(400, 'Invalid latitude/longitude coordinates.');
  }
  if (imageUrl && !imageUrl.startsWith('/uploads/') && !imageUrl.startsWith('https://')) {
    throw new HttpError(400, 'Invalid image URL.');
  }

  const estimatedWeightKg = parseWeightKg(quantityText, totalServings);

  const createdId = withTransaction(db, () => {
    const ins = db.prepare(`
      INSERT INTO food_listings (
        provider_id, listing_type, title, description, category, dietary_tags,
        ingredients, allergens, nutrition_info, quantity_text, total_servings, available_servings,
        estimated_weight_kg, price_per_serving, prepared_at, safe_until, pickup_address,
        lat, lng, pickup_available, delivery_available, image_url, status, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Available', 0, ?, ?)
    `).run(
      currentUser.id,
      listingType,
      title,
      description,
      category,
      JSON.stringify(dietaryTags),
      ingredients || null,
      allergens ? JSON.stringify(allergens) : null,
      nutritionInfo ? JSON.stringify(nutritionInfo) : null,
      quantityText,
      totalServings,
      totalServings,
      estimatedWeightKg,
      pricePerServing,
      preparedAt,
      safeUntil,
      pickupAddress,
      lat,
      lng,
      pickupAvailable ? 1 : 0,
      deliveryAvailable ? 1 : 0,
      imageUrl,
      now,
      now
    );

    const listingId = Number(ins.lastInsertRowid);

    if (listingType === 'donate') {
      db.prepare(`
        INSERT INTO donations (
          listing_id, provider_id, ngo_id, servings, status, verification_code, is_demo, created_at, updated_at
        ) VALUES (?, ?, NULL, ?, 'Available', ?, 0, ?, ?)
      `).run(listingId, currentUser.id, totalServings, generateOtp(), now, now);
    }

    logAudit(db, currentUser.id, 'LISTING_CREATED', 'food_listing', listingId, {
      listing_type: listingType,
      title,
      total_servings: totalServings
    });

    return listingId;
  });

  const row = db.prepare(`
    SELECT f.*, u.name AS provider_name, u.organization_name AS provider_org
    FROM food_listings f
    JOIN users u ON u.id = f.provider_id
    WHERE f.id = ?
  `).get(createdId);

  const alertsSent = dispatchAlertsForListing(db, row);

  sendJson(res, 201, {
    listing: enrichListing(row),
    alerts_dispatched: alertsSent
  });
}

async function updateListing(req, res, db, currentUser, _query, id) {
  requireRole(currentUser, ['provider', 'admin']);
  const listingId = Number(id);
  const existing = db.prepare(`SELECT * FROM food_listings WHERE id = ?`).get(listingId);
  if (!existing) throw new HttpError(404, 'Listing not found.');
  if (currentUser.role !== 'admin' && existing.provider_id !== currentUser.id) {
    throw new HttpError(403, 'You can only modify your own listings.');
  }
  if (['Completed', 'Collected'].includes(existing.status)) {
    throw new HttpError(400, 'Completed listings cannot be modified.');
  }

  const body = await readJsonBody(req);
  const now = Date.now();
  const title = body.title !== undefined ? cleanText(body.title, 100) : existing.title;
  const description = body.description !== undefined ? cleanText(body.description, 500) : existing.description;
  const category = body.category && ALLOWED_CATEGORIES.includes(body.category) ? body.category : existing.category;
  const availableServings = body.available_servings !== undefined
    ? Number(body.available_servings)
    : existing.available_servings;
  const pricePerServing = existing.listing_type === 'donate'
    ? 0
    : (body.price_per_serving !== undefined ? Number(body.price_per_serving) : existing.price_per_serving);
  const safeUntil = body.safe_until !== undefined ? Number(body.safe_until) : existing.safe_until;
  const pickupAddress = body.pickup_address !== undefined ? cleanText(body.pickup_address, 200) : existing.pickup_address;
  const ingredients = body.ingredients !== undefined ? cleanText(body.ingredients, 400) : existing.ingredients;
  const allergens = body.allergens !== undefined
    ? (Array.isArray(body.allergens) ? JSON.stringify(body.allergens.map((a) => cleanText(a, 40)).filter(Boolean)) : null)
    : existing.allergens;
  const requestedStatus = body.status === 'Cancelled' ? 'Cancelled' : existing.status;

  if (title.length < 2) throw new HttpError(400, 'Title must be at least 2 characters.');
  if (!Number.isInteger(availableServings) || availableServings < 0 || availableServings > 2000) {
    throw new HttpError(400, 'available_servings must be a non-negative integer.');
  }
  if (!Number.isFinite(pricePerServing) || pricePerServing < 0 || pricePerServing > 500) {
    throw new HttpError(400, 'Invalid price_per_serving.');
  }
  if (safeUntil <= existing.prepared_at) {
    throw new HttpError(400, 'Collection deadline must be after preparation time.');
  }

  const nextStatus = computeListingStatus(availableServings, existing.total_servings, safeUntil, requestedStatus, now);

  db.prepare(`
    UPDATE food_listings
    SET title = ?, description = ?, category = ?, available_servings = ?,
        price_per_serving = ?, safe_until = ?, pickup_address = ?, ingredients = ?, allergens = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(title, description, category, availableServings, pricePerServing, safeUntil, pickupAddress, ingredients, allergens, nextStatus, now, listingId);

  logAudit(db, currentUser.id, 'LISTING_UPDATED', 'food_listing', listingId, { available_servings: availableServings, status: nextStatus });

  const row = db.prepare(`
    SELECT f.*, u.name AS provider_name, u.organization_name AS provider_org
    FROM food_listings f JOIN users u ON u.id = f.provider_id WHERE f.id = ?
  `).get(listingId);

  sendJson(res, 200, { listing: enrichListing(row) });
}

async function deleteListing(req, res, db, currentUser, _query, id) {
  requireRole(currentUser, ['provider', 'admin']);
  const listingId = Number(id);
  const existing = db.prepare(`SELECT * FROM food_listings WHERE id = ?`).get(listingId);
  if (!existing) throw new HttpError(404, 'Listing not found.');
  if (currentUser.role !== 'admin' && existing.provider_id !== currentUser.id) {
    throw new HttpError(403, 'You can only delete your own listings.');
  }

  const activeCollection = db.prepare(`SELECT id FROM collections WHERE listing_id = ? LIMIT 1`).get(listingId);
  if (activeCollection) {
    throw new HttpError(400, 'Listings with verified collections cannot be deleted for audit integrity.');
  }

  withTransaction(db, () => {
    const now = Date.now();
    const openRes = db.prepare(`
      SELECT id, consumer_id FROM reservations
      WHERE listing_id = ? AND status IN ('Pending', 'Reserved', 'Confirmed', 'Ready for Collection', 'Ready for Pickup')
    `).all(listingId);
    const insNotif = db.prepare(`
      INSERT INTO notifications (user_id, type, title, message, related_listing_id, is_read, created_at)
      VALUES (?, 'LISTING_CANCELLED', ?, ?, NULL, 0, ?)
    `);
    for (const r of openRes) {
      insNotif.run(
        r.consumer_id,
        `Listing Removed: ${existing.title}`,
        'The food provider removed this listing before collection.',
        now
      );
    }
    db.prepare(`DELETE FROM food_listings WHERE id = ?`).run(listingId);
    logAudit(db, currentUser.id, 'LISTING_DELETED', 'food_listing', listingId, { title: existing.title });
  });

  sendJson(res, 200, { ok: true });
}

async function uploadImage(req, res, db, currentUser) {
  requireRole(currentUser, ['provider', 'admin']);
  const { content } = await readMultipartImage(req);
  if (content.length > config.MAX_UPLOAD_BYTES) {
    throw new HttpError(413, 'Image exceeds 3 MB limit.');
  }
  const ext = validateImageMagic(content);
  if (!ext) {
    throw new HttpError(400, 'Only PNG, JPEG, and WebP images are supported.');
  }

  const fileName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${ext}`;
  fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(config.UPLOAD_DIR, fileName), content);
  logAudit(db, currentUser.id, 'IMAGE_UPLOADED', 'upload', null, { fileName });

  sendJson(res, 201, { url: `/uploads/${fileName}` });
}

module.exports = {
  ACTIVE_LISTING_STATUSES,
  computeListingStatus,
  enrichListing,
  listListings,
  getListing,
  createListing,
  updateListing,
  deleteListing,
  uploadImage
};
