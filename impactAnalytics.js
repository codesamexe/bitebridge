'use strict';

const { logAiActivity } = require('../db/database');

const METHODOLOGY_NOTE =
  'Verified Impact counts only transactions confirmed as Collected via OTP/QR verification. ' +
  'Weight uses provider-entered kg/g when explicitly parseable, or a documented 0.35 kg/serving baseline otherwise. ' +
  'CO2e avoided uses 2.5 kg CO2e per kg food waste prevented.';

const RANGE_MS = {
  today: 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  '90d': 90 * 24 * 60 * 60 * 1000,
  all: null
};

function resolveRange(rangeKey = 'all', now = Date.now()) {
  const key = Object.prototype.hasOwnProperty.call(RANGE_MS, rangeKey) ? rangeKey : 'all';
  const span = RANGE_MS[key];
  return {
    key,
    spanMs: span,
    startMs: span ? now - span : 0,
    prevStartMs: span ? now - 2 * span : null,
    prevEndMs: span ? now - span : null
  };
}

/**
 * Extracts a generalized neighborhood/city label from a pickup address
 * without exposing house numbers or personal street details.
 */
function generalizeArea(address) {
  const parts = String(address || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) return parts.slice(-2).join(', ');
  if (parts.length === 1) return parts[0].replace(/^\d+\s+/, '').slice(0, 40) || 'Local Area';
  return 'Unspecified Area';
}

function hasExplicitWeight(qtyText) {
  return /\d+(?:\.\d+)?\s*(?:kg|g|gm|grams?)\b/i.test(String(qtyText || ''));
}

function buildGranularityBuckets(db, whereClause, params, granularity = 'daily', now = Date.now()) {
  const buckets = [];
  if (granularity === 'weekly') {
    for (let i = 7; i >= 0; i -= 1) {
      const endMs = now - i * 7 * 24 * 60 * 60 * 1000;
      const startMs = endMs - 7 * 24 * 60 * 60 * 1000;
      const d = new Date(startMs);
      const label = `Wk ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
      const row = db.prepare(`
        SELECT
          COUNT(ir.id) AS collections,
          COALESCE(SUM(ir.meals_rescued), 0) AS meals,
          COALESCE(SUM(ir.estimated_kg_saved), 0) AS kg,
          COALESCE(SUM(CASE WHEN ir.collector_role = 'ngo' THEN ir.meals_rescued ELSE 0 END), 0) AS ngo_meals
        FROM impact_records ir
        ${whereClause} AND ir.recorded_at >= ? AND ir.recorded_at < ?
      `).get(...params, startMs, endMs);
      buckets.push({
        label,
        meals_rescued: Number(row.meals),
        estimated_kg_saved: Math.round(Number(row.kg) * 100) / 100,
        collections: Number(row.collections),
        ngo_meals: Number(row.ngo_meals)
      });
    }
    return buckets;
  }

  if (granularity === 'monthly') {
    for (let i = 5; i >= 0; i -= 1) {
      const start = new Date(now);
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      start.setMonth(start.getMonth() - i);
      const end = new Date(start);
      end.setMonth(end.getMonth() + 1);
      const label = start.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
      const row = db.prepare(`
        SELECT
          COUNT(ir.id) AS collections,
          COALESCE(SUM(ir.meals_rescued), 0) AS meals,
          COALESCE(SUM(ir.estimated_kg_saved), 0) AS kg,
          COALESCE(SUM(CASE WHEN ir.collector_role = 'ngo' THEN ir.meals_rescued ELSE 0 END), 0) AS ngo_meals
        FROM impact_records ir
        ${whereClause} AND ir.recorded_at >= ? AND ir.recorded_at < ?
      `).get(...params, start.getTime(), end.getTime());
      buckets.push({
        label,
        meals_rescued: Number(row.meals),
        estimated_kg_saved: Math.round(Number(row.kg) * 100) / 100,
        collections: Number(row.collections),
        ngo_meals: Number(row.ngo_meals)
      });
    }
    return buckets;
  }

  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(now - i * 24 * 60 * 60 * 1000);
    d.setHours(0, 0, 0, 0);
    const startMs = d.getTime();
    const endMs = startMs + 24 * 60 * 60 * 1000;
    const label = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const row = db.prepare(`
      SELECT
        COUNT(ir.id) AS collections,
        COALESCE(SUM(ir.meals_rescued), 0) AS meals,
        COALESCE(SUM(ir.estimated_kg_saved), 0) AS kg,
        COALESCE(SUM(CASE WHEN ir.collector_role = 'ngo' THEN ir.meals_rescued ELSE 0 END), 0) AS ngo_meals
      FROM impact_records ir
      ${whereClause} AND ir.recorded_at >= ? AND ir.recorded_at < ?
    `).get(...params, startMs, endMs);
    buckets.push({
      label,
      meals_rescued: Number(row.meals),
      estimated_kg_saved: Math.round(Number(row.kg) * 100) / 100,
      collections: Number(row.collections),
      ngo_meals: Number(row.ngo_meals)
    });
  }
  return buckets;
}

/**
 * Agent 4: Impact Analytics Agent
 * Computes strictly verified rescue metrics and documented environmental estimates.
 */
function getImpactAnalytics(db, options = {}) {
  const started = Date.now();
  const now = started;
  const providerIdFilter = options.providerId ? Number(options.providerId) : null;
  const ngoIdFilter = options.ngoId ? Number(options.ngoId) : null;
  const range = resolveRange(options.range || 'all', now);
  const granularity = ['daily', 'weekly', 'monthly'].includes(options.granularity) ? options.granularity : 'daily';

  let baseWhere = 'WHERE 1=1';
  const baseParams = [];
  if (providerIdFilter) {
    baseWhere += ' AND ir.provider_id = ?';
    baseParams.push(providerIdFilter);
  }
  if (ngoIdFilter) {
    baseWhere += " AND ir.collector_id = ? AND ir.collector_role = 'ngo'";
    baseParams.push(ngoIdFilter);
  }

  let rangeWhere = baseWhere;
  const rangeParams = [...baseParams];
  if (range.startMs > 0) {
    rangeWhere += ' AND ir.recorded_at >= ?';
    rangeParams.push(range.startMs);
  }

  const totals = db.prepare(`
    SELECT
      COUNT(ir.id) AS verified_collections,
      COALESCE(SUM(ir.meals_rescued), 0) AS verified_meals_rescued,
      COALESCE(SUM(CASE WHEN ir.collector_role = 'consumer' THEN ir.meals_rescued ELSE 0 END), 0) AS consumer_meals_rescued,
      COALESCE(SUM(CASE WHEN ir.collector_role = 'ngo' THEN ir.meals_rescued ELSE 0 END), 0) AS ngo_meals_donated,
      COALESCE(SUM(CASE WHEN ir.collector_role = 'ngo' THEN 1 ELSE 0 END), 0) AS ngo_collections,
      COALESCE(SUM(ir.estimated_kg_saved), 0) AS estimated_kg_saved,
      COALESCE(SUM(ir.estimated_co2_kg_avoided), 0) AS estimated_co2_kg_avoided,
      COALESCE(SUM(ir.savings_inr), 0) AS estimated_consumer_savings_inr
    FROM impact_records ir
    ${rangeWhere}
  `).get(...rangeParams);

  // Previous equal-length period for comparison mode
  let comparison = null;
  if (range.prevStartMs !== null) {
    const prev = db.prepare(`
      SELECT
        COUNT(ir.id) AS verified_collections,
        COALESCE(SUM(ir.meals_rescued), 0) AS verified_meals_rescued,
        COALESCE(SUM(ir.estimated_kg_saved), 0) AS estimated_kg_saved
      FROM impact_records ir
      ${baseWhere} AND ir.recorded_at >= ? AND ir.recorded_at < ?
    `).get(...baseParams, range.prevStartMs, range.prevEndMs);
    comparison = {
      previous_meals_rescued: Number(prev.verified_meals_rescued),
      previous_collections: Number(prev.verified_collections),
      previous_kg_saved: Math.round(Number(prev.estimated_kg_saved) * 100) / 100,
      meals_delta: Number(totals.verified_meals_rescued) - Number(prev.verified_meals_rescued),
      collections_delta: Number(totals.verified_collections) - Number(prev.verified_collections)
    };
  }

  // Weight completeness check (actual parsed kg vs fallback baseline)
  const weightRows = db.prepare(`
    SELECT f.quantity_text
    FROM impact_records ir
    JOIN food_listings f ON f.id = ir.listing_id
    ${rangeWhere}
  `).all(...rangeParams);
  let explicitWeightCount = 0;
  for (const r of weightRows) {
    if (hasExplicitWeight(r.quantity_text)) explicitWeightCount += 1;
  }

  const participatingProviders = db.prepare(`
    SELECT COUNT(DISTINCT id) AS cnt FROM users WHERE role = 'provider' AND is_active = 1
  `).get().cnt;
  const participatingConsumers = db.prepare(`
    SELECT COUNT(DISTINCT id) AS cnt FROM users WHERE role = 'consumer' AND is_active = 1
  `).get().cnt;
  const participatingNgos = db.prepare(`
    SELECT COUNT(DISTINCT id) AS cnt FROM users WHERE role = 'ngo' AND is_active = 1 AND is_verified = 1
  `).get().cnt;
  const activeProvidersWithCollections = db.prepare(`
    SELECT COUNT(DISTINCT ir.provider_id) AS cnt FROM impact_records ir ${rangeWhere}
  `).get(...rangeParams).cnt;
  const activeNgosWithCollections = db.prepare(`
    SELECT COUNT(DISTINCT ir.collector_id) AS cnt FROM impact_records ir ${rangeWhere} AND ir.collector_role = 'ngo'
  `).get(...rangeParams).cnt;

  const dayStart = now - 24 * 60 * 60 * 1000;
  const weekStart = now - 7 * 24 * 60 * 60 * 1000;
  const monthStart = now - 30 * 24 * 60 * 60 * 1000;
  const periodStats = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN ir.recorded_at >= ? THEN ir.meals_rescued ELSE 0 END), 0) AS daily_meals,
      COALESCE(SUM(CASE WHEN ir.recorded_at >= ? THEN ir.meals_rescued ELSE 0 END), 0) AS weekly_meals,
      COALESCE(SUM(CASE WHEN ir.recorded_at >= ? THEN ir.meals_rescued ELSE 0 END), 0) AS monthly_meals,
      COALESCE(SUM(CASE WHEN ir.recorded_at >= ? THEN ir.estimated_kg_saved ELSE 0 END), 0) AS daily_kg,
      COALESCE(SUM(CASE WHEN ir.recorded_at >= ? THEN ir.estimated_kg_saved ELSE 0 END), 0) AS weekly_kg,
      COALESCE(SUM(CASE WHEN ir.recorded_at >= ? THEN ir.estimated_kg_saved ELSE 0 END), 0) AS monthly_kg
    FROM impact_records ir
    ${baseWhere}
  `).get(dayStart, weekStart, monthStart, dayStart, weekStart, monthStart, ...baseParams);

  const dailyTrend = buildGranularityBuckets(db, baseWhere, baseParams, 'daily', now);
  const trendSeries = granularity === 'daily'
    ? dailyTrend
    : buildGranularityBuckets(db, baseWhere, baseParams, granularity, now);

  // Category distribution across verified collections
  const categoryDistribution = db.prepare(`
    SELECT f.category, COALESCE(SUM(ir.meals_rescued), 0) AS meals, COUNT(ir.id) AS collections
    FROM impact_records ir
    JOIN food_listings f ON f.id = ir.listing_id
    ${rangeWhere}
    GROUP BY f.category
    ORDER BY meals DESC
  `).all(...rangeParams).map((r) => ({
    category: r.category,
    meals: Number(r.meals),
    collections: Number(r.collections)
  }));

  // Provider contribution (approved organization_name or anonymized label, no private contact info)
  const providerContribution = db.prepare(`
    SELECT
      ir.provider_id,
      COALESCE(NULLIF(TRIM(u.organization_name), ''), 'Provider #' || ir.provider_id) AS label,
      COALESCE(SUM(ir.meals_rescued), 0) AS meals,
      ROUND(COALESCE(SUM(ir.estimated_kg_saved), 0), 2) AS kg_saved,
      COUNT(ir.id) AS collections
    FROM impact_records ir
    JOIN users u ON u.id = ir.provider_id
    ${rangeWhere}
    GROUP BY ir.provider_id
    ORDER BY meals DESC
    LIMIT 6
  `).all(...rangeParams).map((r) => ({
    label: r.label,
    meals: Number(r.meals),
    kg_saved: Number(r.kg_saved),
    collections: Number(r.collections)
  }));

  // Location-based impact (generalized neighborhood/city only, never street addresses)
  const locRows = db.prepare(`
    SELECT f.pickup_address, ROUND(f.lat, 2) AS grid_lat, ROUND(f.lng, 2) AS grid_lng,
           ir.meals_rescued, ir.estimated_kg_saved
    FROM impact_records ir
    JOIN food_listings f ON f.id = ir.listing_id
    ${rangeWhere}
  `).all(...rangeParams);
  const locMap = new Map();
  for (const r of locRows) {
    const area = generalizeArea(r.pickup_address);
    const cur = locMap.get(area) || { area, meals: 0, kg_saved: 0, collections: 0, grid_lat: r.grid_lat, grid_lng: r.grid_lng };
    cur.meals += Number(r.meals_rescued);
    cur.kg_saved = Math.round((cur.kg_saved + Number(r.estimated_kg_saved)) * 100) / 100;
    cur.collections += 1;
    locMap.set(area, cur);
  }
  const locationDistribution = Array.from(locMap.values()).sort((a, b) => b.meals - a.meals).slice(0, 8);

  const resStatusCounts = db.prepare(`
    SELECT status, COUNT(*) AS cnt, COALESCE(SUM(quantity), 0) AS servings
    FROM reservations
    GROUP BY status
  `).all();
  const donStatusCounts = db.prepare(`
    SELECT status, COUNT(*) AS cnt, COALESCE(SUM(servings), 0) AS servings
    FROM donations
    GROUP BY status
  `).all();

  logAiActivity(
    db,
    'Impact Analytics Agent',
    'COMPUTE_IMPACT',
    null,
    `range=${range.key}, granularity=${granularity}`,
    `mealsRescued=${totals.verified_meals_rescued}, collections=${totals.verified_collections}`,
    Date.now() - started
  );

  return {
    agent: 'Impact Analytics Agent',
    range: range.key,
    granularity,
    freshness_timestamp: now,
    verified_impact: {
      verified_meals_rescued: Number(totals.verified_meals_rescued),
      verified_collections: Number(totals.verified_collections),
      consumer_meals_rescued: Number(totals.consumer_meals_rescued),
      ngo_meals_donated: Number(totals.ngo_meals_donated),
      ngo_collections: Number(totals.ngo_collections),
      participating_providers: participatingProviders,
      participating_consumers: participatingConsumers,
      providers_with_verified_rescues: activeProvidersWithCollections,
      participating_ngos: participatingNgos,
      ngos_with_verified_rescues: activeNgosWithCollections,
      periods: {
        daily_meals: Number(periodStats.daily_meals),
        weekly_meals: Number(periodStats.weekly_meals),
        monthly_meals: Number(periodStats.monthly_meals)
      }
    },
    estimated_impact: {
      estimated_kg_saved: Math.round(Number(totals.estimated_kg_saved) * 100) / 100,
      estimated_co2_kg_avoided: Math.round(Number(totals.estimated_co2_kg_avoided) * 100) / 100,
      estimated_consumer_savings_inr: Math.round(Number(totals.estimated_consumer_savings_inr) * 100) / 100,
      weight_data_completeness: {
        total_records: weightRows.length,
        explicit_weight_records: explicitWeightCount,
        baseline_estimated_records: weightRows.length - explicitWeightCount
      },
      periods_kg: {
        daily_kg: Math.round(Number(periodStats.daily_kg) * 100) / 100,
        weekly_kg: Math.round(Number(periodStats.weekly_kg) * 100) / 100,
        monthly_kg: Math.round(Number(periodStats.monthly_kg) * 100) / 100
      }
    },
    comparison,
    daily_trend: dailyTrend,
    trend_series: trendSeries,
    category_distribution: categoryDistribution,
    provider_contribution: providerContribution,
    location_distribution: locationDistribution,
    excluded_transactions_summary: {
      reservations_by_status: resStatusCounts,
      donations_by_status: donStatusCounts
    },
    methodology: METHODOLOGY_NOTE
  };
}

module.exports = {
  METHODOLOGY_NOTE,
  RANGE_MS,
  resolveRange,
  getImpactAnalytics
};
