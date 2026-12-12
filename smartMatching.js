'use strict';

const { haversineKm, safeJsonParse } = require('../utils/validation');
const { classifyUrgency } = require('./urgencyAlert');
const { logAiActivity } = require('../db/database');

/**
 * Agent 2: Smart Food Matching Agent
 * Ranks available listings using a transparent weighted scoring model:
 * - Proximity (35 pts)
 * - Urgency / Collection Window (25 pts)
 * - Affordability (20 pts)
 * - Dietary & Category Fit (15 pts)
 * - Availability Depth (5 pts)
 */
function matchListingsForUser(db, options = {}) {
  const started = Date.now();
  const now = started;
  const userLat = typeof options.lat === 'number' && Number.isFinite(options.lat) ? options.lat : null;
  const userLng = typeof options.lng === 'number' && Number.isFinite(options.lng) ? options.lng : null;
  const userLoc = userLat !== null && userLng !== null ? { lat: userLat, lng: userLng } : null;
  const maxPrice = options.maxPrice != null && options.maxPrice !== '' ? Number(options.maxPrice) : Infinity;
  const maxKm = options.maxKm != null && options.maxKm !== '' ? Number(options.maxKm) : Infinity;
  const preferredDiet = (options.diet || '').trim();
  const role = options.role || 'consumer';
  const dietaryPrefs = Array.isArray(options.dietary_preferences) ? options.dietary_preferences : [];

  const listingTypeFilter = role === 'ngo' ? "('donate', 'sell')" : "('sell')";

  const rows = db.prepare(`
    SELECT f.*, u.name AS provider_name, u.organization_name AS provider_org
    FROM food_listings f
    JOIN users u ON u.id = f.provider_id
    WHERE f.safe_until > ?
      AND f.available_servings > 0
      AND f.status IN ('Available', 'Partially Reserved', 'Reserved', 'Confirmed')
      AND f.listing_type IN ${listingTypeFilter}
    ORDER BY f.safe_until ASC
  `).all(now);

  const ranked = [];

  for (const row of rows) {
    if (row.price_per_serving > maxPrice) continue;
    if (preferredDiet && row.category.toLowerCase() !== preferredDiet.toLowerCase()) continue;

    const listingLoc = (typeof row.lat === 'number' && typeof row.lng === 'number')
      ? { lat: row.lat, lng: row.lng }
      : null;
    const distanceKm = userLoc && listingLoc ? haversineKm(userLoc, listingLoc) : null;
    if (distanceKm !== null && distanceKm > maxKm) continue;

    const urgency = classifyUrgency(row.safe_until, row.available_servings, now);
    if (urgency.level === 'Expired') continue;

    const reasons = [];
    let score = 0;

    let proximityPts = 14;
    if (distanceKm !== null) {
      if (distanceKm <= 1) {
        proximityPts = 35;
        reasons.push(`Very close (${distanceKm.toFixed(1)} km away)`);
      } else if (distanceKm <= 3) {
        proximityPts = 28;
        reasons.push(`Nearby (${distanceKm.toFixed(1)} km away)`);
      } else if (distanceKm <= 5) {
        proximityPts = 20;
        reasons.push(`Within 5 km (${distanceKm.toFixed(1)} km)`);
      } else if (distanceKm <= 10) {
        proximityPts = 11;
        reasons.push(`${distanceKm.toFixed(1)} km away`);
      } else {
        proximityPts = 4;
      }
    } else {
      reasons.push('Location coordinates unavailable (neutral proximity score)');
    }
    score += proximityPts;

    let urgencyPts = 10;
    if (urgency.level === 'High Urgency') {
      urgencyPts = 25;
      reasons.push(`High urgency (${urgency.minutes_remaining}m left to collect)`);
    } else if (urgency.level === 'Moderate') {
      urgencyPts = 18;
      reasons.push(`Collect within ${urgency.time_label}`);
    } else {
      reasons.push(`${urgency.time_label} remaining`);
    }
    score += urgencyPts;

    let affordPts = 5;
    if (row.listing_type === 'donate' || row.price_per_serving === 0) {
      affordPts = 20;
      reasons.push('Free donation / ₹0 contribution');
    } else if (row.price_per_serving <= 30) {
      affordPts = 18;
      reasons.push(`Highly affordable (₹${row.price_per_serving}/serving)`);
    } else if (row.price_per_serving <= 60) {
      affordPts = 13;
      reasons.push(`Affordable (₹${row.price_per_serving}/serving)`);
    } else if (row.price_per_serving <= 100) {
      affordPts = 8;
    }
    score += affordPts;

    const tags = safeJsonParse(row.dietary_tags, []);
    let dietPts = 7;
    if (dietaryPrefs.length > 0) {
      const matched = dietaryPrefs.some(
        (pref) =>
          pref.toLowerCase() === row.category.toLowerCase() ||
          tags.some((t) => String(t).toLowerCase() === pref.toLowerCase())
      );
      if (matched) {
        dietPts = 15;
        reasons.push(`Matches your ${dietaryPrefs.join('/')} preference`);
      } else if (dietaryPrefs.includes('Veg') && row.category === 'Non-Veg') {
        dietPts = 0;
        score -= 20;
      }
    } else if (preferredDiet) {
      dietPts = 15;
      reasons.push(`Matches ${preferredDiet} filter`);
    }
    score += dietPts;

    const availPts = Math.min(5, Math.ceil(row.available_servings / 5));
    score += availPts;
    if (row.available_servings >= 5) {
      reasons.push(`${row.available_servings} servings available`);
    }

    const finalScore = Math.max(0, Math.min(100, Math.round(score)));

    ranked.push({
      listing_id: row.id,
      title: row.title,
      category: row.category,
      listing_type: row.listing_type,
      provider_org: row.provider_org || row.provider_name,
      pickup_address: row.pickup_address,
      price_per_serving: row.price_per_serving,
      available_servings: row.available_servings,
      safe_until: row.safe_until,
      distance_km: distanceKm,
      urgency,
      match_score: finalScore,
      score_breakdown: {
        proximity: proximityPts,
        urgency: urgencyPts,
        affordability: affordPts,
        dietary_fit: dietPts,
        availability: availPts
      },
      reasons
    });
  }

  ranked.sort((a, b) => b.match_score - a.match_score || a.safe_until - b.safe_until);
  const top = ranked.slice(0, Number(options.limit) || 6);
  const urgentMatched = top.filter((r) => r.urgency.level === 'High Urgency').length;

  const summaryMessage = ranked.length === 0
    ? 'No active surplus listings match your current filters.'
    : `${ranked.length} active food listing(s) match your criteria.${urgentMatched ? ` ${urgentMatched} have a collection deadline approaching soon.` : ''}`;

  logAiActivity(
    db,
    'Smart Matching Agent',
    'RANK_LISTINGS',
    options.userId || null,
    `role=${role}, diet=${preferredDiet || 'any'}, maxPrice=${Number.isFinite(maxPrice) ? maxPrice : 'any'}`,
    `evaluated=${rows.length}, matched=${top.length}`,
    Date.now() - started
  );

  return {
    agent: 'Smart Food Matching Agent',
    algorithm: 'Transparent Weighted Scoring (Proximity 35%, Urgency 25%, Affordability 20%, Dietary Fit 15%, Availability 5%)',
    summary_message: summaryMessage,
    total_evaluated: rows.length,
    recommendations: top
  };
}

module.exports = {
  matchListingsForUser
};
