'use strict';

const { getMealWindow } = require('../utils/validation');
const { logAiActivity } = require('../db/database');

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WINDOWS = ['breakfast', 'lunch', 'snacks', 'dinner'];

/**
 * Agent 1: Surplus Prediction Agent
 * Uses a transparent recency-weighted baseline over provider_history and past listings.
 * Never claims a trained ML model; clearly reports sample count and insufficient data.
 */
function predictSurplusForProvider(db, providerId, options = {}) {
  const started = Date.now();
  const now = started;
  const targetDay = Number.isInteger(Number(options.day_of_week))
    ? Number(options.day_of_week)
    : new Date(now).getDay();
  const targetWindow = WINDOWS.includes(options.meal_window)
    ? options.meal_window
    : getMealWindow(now);

  const historyRows = db.prepare(`
    SELECT id, day_of_week, meal_window, listed_servings, collected_servings,
           expired_servings, provider_corrected_servings, correction_note, recorded_at
    FROM provider_history
    WHERE provider_id = ?
    ORDER BY recorded_at DESC
    LIMIT 200
  `).all(providerId);

  const listingRows = db.prepare(`
    SELECT id, total_servings, available_servings, prepared_at, status
    FROM food_listings
    WHERE provider_id = ?
      AND id NOT IN (SELECT listing_id FROM provider_history WHERE provider_id = ? AND listing_id IS NOT NULL)
    ORDER BY prepared_at DESC
    LIMIT 100
  `).all(providerId, providerId);

  const normalizedSamples = [];

  for (const h of historyRows) {
    const effective = h.provider_corrected_servings != null
      ? Number(h.provider_corrected_servings)
      : Number(h.listed_servings);
    normalizedSamples.push({
      day_of_week: h.day_of_week,
      meal_window: h.meal_window,
      surplus_servings: effective,
      collected_servings: Number(h.collected_servings || 0),
      expired_servings: Number(h.expired_servings || 0),
      is_corrected: h.provider_corrected_servings != null,
      recorded_at: h.recorded_at
    });
  }

  for (const l of listingRows) {
    const dt = new Date(l.prepared_at);
    normalizedSamples.push({
      day_of_week: dt.getDay(),
      meal_window: getMealWindow(l.prepared_at),
      surplus_servings: Number(l.total_servings),
      collected_servings: Math.max(0, Number(l.total_servings) - Number(l.available_servings)),
      expired_servings: l.status === 'Expired' ? Number(l.available_servings) : 0,
      is_corrected: false,
      recorded_at: l.prepared_at
    });
  }

  const exactMatches = normalizedSamples.filter(
    (s) => s.day_of_week === targetDay && s.meal_window === targetWindow
  );
  const windowMatches = normalizedSamples.filter((s) => s.meal_window === targetWindow);
  const pool = exactMatches.length >= 2
    ? exactMatches
    : windowMatches.length >= 2
      ? windowMatches
      : normalizedSamples;

  if (pool.length === 0) {
    logAiActivity(
      db,
      'Surplus Prediction Agent',
      'PREDICT_SURPLUS',
      providerId,
      `${DAY_NAMES[targetDay]} ${targetWindow}`,
      'Insufficient Data (0 samples)',
      Date.now() - started
    );
    return {
      agent: 'Surplus Prediction Agent',
      provider_id: providerId,
      day_of_week: targetDay,
      day_name: DAY_NAMES[targetDay],
      meal_window: targetWindow,
      predicted_servings: null,
      confidence_score: 0,
      confidence_label: 'Insufficient Data',
      sample_count: 0,
      model_used: 'Transparent Baseline (Insufficient historical data)',
      actionable_suggestion: 'No historical listings or surplus records exist yet. Publish listings or log baseline counts to unlock surplus predictions.',
      explanation: 'No historical listings or surplus records exist yet for this provider.',
      window_breakdown: WINDOWS.map((w) => ({ meal_window: w, sample_count: 0, avg_servings: null })),
      recent_corrections: []
    };
  }

  let weightSum = 0;
  let weightedTotal = 0;
  pool.forEach((sample, idx) => {
    const recencyWeight = Math.max(0.4, 1 - idx * 0.08);
    const exactBonus = (sample.day_of_week === targetDay && sample.meal_window === targetWindow) ? 1.5 : 1.0;
    const correctionBonus = sample.is_corrected ? 1.3 : 1.0;
    const w = recencyWeight * exactBonus * correctionBonus;
    weightSum += w;
    weightedTotal += sample.surplus_servings * w;
  });

  const predictedServings = Math.round((weightedTotal / weightSum) * 10) / 10;
  const lowBand = Math.max(1, Math.floor(predictedServings * 0.85));
  const highBand = Math.max(lowBand + 1, Math.ceil(predictedServings * 1.15));

  const values = pool.map((p) => p.surplus_servings);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length;
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 1;
  const sampleFactor = Math.min(1, pool.length / 8);
  const exactFactor = exactMatches.length > 0 ? 1.0 : 0.78;
  const stabilityFactor = Math.max(0.35, 1 - Math.min(0.65, cv * 0.6));
  const confidenceScore = Math.round(Math.min(0.92, Math.max(0.18, sampleFactor * exactFactor * stabilityFactor)) * 100) / 100;

  let confidenceLabel = 'Low';
  if (pool.length < 3) confidenceLabel = 'Low (Limited History)';
  else if (confidenceScore >= 0.72) confidenceLabel = 'High';
  else if (confidenceScore >= 0.45) confidenceLabel = 'Moderate';

  const windowBreakdown = WINDOWS.map((w) => {
    const rows = normalizedSamples.filter((s) => s.meal_window === w);
    const avg = rows.length
      ? Math.round((rows.reduce((a, r) => a + r.surplus_servings, 0) / rows.length) * 10) / 10
      : null;
    return { meal_window: w, sample_count: rows.length, avg_servings: avg };
  });

  const modelUsed = exactMatches.length >= 2
    ? 'Recency-Weighted Weekday & Meal-Window Baseline'
    : 'Recency-Weighted Provider Average Baseline';

  const actionableSuggestion =
    `Prediction: Historical records indicate approximately ${lowBand}–${highBand} meals may remain as surplus during ${DAY_NAMES[targetDay]} ${targetWindow}. Consider publishing an early surplus listing.`;

  const explanation = exactMatches.length >= 2
    ? `Estimated from ${exactMatches.length} past ${DAY_NAMES[targetDay]} ${targetWindow} records (plus provider corrections where recorded).`
    : `Limited ${DAY_NAMES[targetDay]} ${targetWindow} history (${exactMatches.length} exact matches); computed from ${pool.length} overall provider records.`;

  const existingPred = db.prepare(`
    SELECT id, provider_adjusted_servings, provider_feedback
    FROM surplus_predictions
    WHERE provider_id = ? AND day_of_week = ? AND meal_window = ?
    ORDER BY updated_at DESC LIMIT 1
  `).get(providerId, targetDay, targetWindow);

  let predictionId;
  if (existingPred) {
    db.prepare(`
      UPDATE surplus_predictions
      SET predicted_servings = ?, confidence_score = ?, confidence_label = ?,
          model_used = ?, sample_count = ?, updated_at = ?
      WHERE id = ?
    `).run(predictedServings, confidenceScore, confidenceLabel, modelUsed, pool.length, now, existingPred.id);
    predictionId = existingPred.id;
  } else {
    const ins = db.prepare(`
      INSERT INTO surplus_predictions (
        provider_id, day_of_week, meal_window, predicted_servings,
        confidence_score, confidence_label, model_used, sample_count,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      providerId, targetDay, targetWindow, predictedServings,
      confidenceScore, confidenceLabel, modelUsed, pool.length, now, now
    );
    predictionId = Number(ins.lastInsertRowid);
  }

  const recentCorrections = db.prepare(`
    SELECT id, day_of_week, meal_window, listed_servings, provider_corrected_servings, correction_note, recorded_at
    FROM provider_history
    WHERE provider_id = ? AND provider_corrected_servings IS NOT NULL
    ORDER BY recorded_at DESC
    LIMIT 5
  `).all(providerId);

  logAiActivity(
    db,
    'Surplus Prediction Agent',
    'PREDICT_SURPLUS',
    providerId,
    `${DAY_NAMES[targetDay]} ${targetWindow}`,
    `predicted=${predictedServings} (${confidenceLabel}, samples=${pool.length})`,
    Date.now() - started
  );

  return {
    agent: 'Surplus Prediction Agent',
    prediction_id: predictionId,
    provider_id: providerId,
    day_of_week: targetDay,
    day_name: DAY_NAMES[targetDay],
    meal_window: targetWindow,
    predicted_servings: predictedServings,
    provider_adjusted_servings: existingPred ? existingPred.provider_adjusted_servings : null,
    provider_feedback: existingPred ? existingPred.provider_feedback : '',
    confidence_score: confidenceScore,
    confidence_label: confidenceLabel,
    sample_count: pool.length,
    model_used: modelUsed,
    actionable_suggestion: actionableSuggestion,
    explanation,
    window_breakdown: windowBreakdown,
    recent_corrections: recentCorrections
  };
}

function saveProviderCorrection(db, providerId, payload) {
  const now = Date.now();
  const dayOfWeek = Number(payload.day_of_week);
  const mealWindow = payload.meal_window;
  const correctedServings = Number(payload.corrected_servings);
  const note = String(payload.note || '').trim().slice(0, 300);

  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    throw Object.assign(new Error('day_of_week must be between 0 (Sunday) and 6 (Saturday).'), { status: 400 });
  }
  if (!WINDOWS.includes(mealWindow)) {
    throw Object.assign(new Error('meal_window must be breakfast, lunch, snacks, or dinner.'), { status: 400 });
  }
  if (!Number.isFinite(correctedServings) || correctedServings < 0 || correctedServings > 2000) {
    throw Object.assign(new Error('corrected_servings must be between 0 and 2000.'), { status: 400 });
  }

  const currentPred = predictSurplusForProvider(db, providerId, { day_of_week: dayOfWeek, meal_window: mealWindow });

  if (currentPred.prediction_id) {
    db.prepare(`
      UPDATE surplus_predictions
      SET provider_adjusted_servings = ?, provider_feedback = ?, updated_at = ?
      WHERE id = ? AND provider_id = ?
    `).run(correctedServings, note, now, currentPred.prediction_id, providerId);
  }

  db.prepare(`
    INSERT INTO provider_history (
      provider_id, listing_id, day_of_week, meal_window,
      listed_servings, collected_servings, expired_servings,
      predicted_servings, provider_corrected_servings, correction_note, recorded_at
    ) VALUES (?, NULL, ?, ?, ?, 0, 0, ?, ?, ?, ?)
  `).run(
    providerId,
    dayOfWeek,
    mealWindow,
    Math.round(correctedServings),
    currentPred.predicted_servings,
    correctedServings,
    note || 'Provider reviewed and corrected surplus estimate',
    now
  );

  return predictSurplusForProvider(db, providerId, { day_of_week: dayOfWeek, meal_window: mealWindow });
}

module.exports = {
  DAY_NAMES,
  WINDOWS,
  predictSurplusForProvider,
  saveProviderCorrection
};
