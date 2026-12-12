'use strict';

const config = require('../config');
const { predictSurplusForProvider } = require('./surplusPrediction');
const { matchListingsForUser } = require('./smartMatching');
const { scanAndDispatchUrgentAlerts, SAFETY_DISCLAIMER } = require('./urgencyAlert');
const { getImpactAnalytics, resolveRange } = require('./impactAnalytics');
const { answerNutritionQuestion, analyzeListingNutrition } = require('./nutrilife');
const { logAiActivity } = require('../db/database');

/**
 * Central BiteBridge AI Coordinator
 * Exposes a unified health & live status summary across all 5 specialized agents,
 * plus recent AI agent activity logs and a conversational tool-routing assistant.
 */
function getCoordinatorOverview(db, user = null) {
  const urgencyStatus = scanAndDispatchUrgentAlerts(db, user?.id || null);
  const impact = getImpactAnalytics(db);
  const activeListings = db.prepare(`
    SELECT COUNT(*) AS cnt FROM food_listings
    WHERE safe_until > ? AND available_servings > 0
      AND status IN ('Available', 'Partially Reserved', 'Reserved', 'Confirmed')
  `).get(Date.now()).cnt;

  let providerPrediction = null;
  if (user && user.role === 'provider') {
    providerPrediction = predictSurplusForProvider(db, user.id);
  }

  const recentActivity = db.prepare(`
    SELECT id, agent_name, action, input_summary, output_summary, execution_ms, created_at
    FROM ai_agent_activity
    ORDER BY created_at DESC
    LIMIT 15
  `).all();

  return {
    coordinator: 'Central BiteBridge AI',
    active_listings: activeListings,
    agents: [
      {
        id: 'surplus-prediction',
        name: 'Surplus Prediction Agent',
        status: 'Active',
        summary: providerPrediction
          ? `Latest baseline: ${providerPrediction.predicted_servings ?? 'Insufficient data'} servings (${providerPrediction.confidence_label})`
          : 'Analyzes provider history, weekdays, and meal timings'
      },
      {
        id: 'smart-matching',
        name: 'Smart Food Matching Agent',
        status: 'Active',
        summary: `Ready to rank ${activeListings} active listings by distance, urgency, affordability, and diet`
      },
      {
        id: 'urgency-alert',
        name: 'Intelligent Alert Agent',
        status: 'Active',
        summary: `${urgencyStatus.urgent_listings_count} high-urgency listings & ${urgencyStatus.approaching_pickups_count} approaching pickups monitored`,
        disclaimer: SAFETY_DISCLAIMER
      },
      {
        id: 'impact-analytics',
        name: 'Impact Analytics Agent',
        status: 'Active',
        summary: `${impact.verified_impact.verified_meals_rescued} verified meals rescued across ${impact.verified_impact.verified_collections} collections`
      },
      {
        id: 'nutrilife',
        name: 'NutriLife Agent',
        status: 'Active',
        summary: 'Provides verified ingredient/allergen screening & honest nutrition Q&A'
      }
    ],
    recent_activity: recentActivity
  };
}

/**
 * Unified Central BiteBridge AI Assistant handler.
 * Routes user questions to the live backend agents (and optionally enriches with Gemini 4 Hydrogen).
 */
async function handleCentralAiChat(db, { message, currentUser = null, lat = null, lng = null }) {
  const started = Date.now();
  const q = String(message || '').trim().slice(0, 500);
  if (q.length < 2) {
    throw Object.assign(new Error('Please enter a message for BiteBridge AI.'), { status: 400 });
  }

  const lower = q.toLowerCase();
  const toolContext = {};

  if (lower.includes('impact') || lower.includes('rescued') || lower.includes('stat') || lower.includes('co2')) {
    toolContext.impact = getImpactAnalytics(db);
  }
  if (lower.includes('predict') || lower.includes('surplus') || lower.includes('forecast')) {
    if (currentUser?.role === 'provider') {
      toolContext.surplus_prediction = predictSurplusForProvider(db, currentUser.id);
    }
  }
  if (lower.includes('match') || lower.includes('meal') || lower.includes('food') || lower.includes('near') || lower.includes('hungry') || lower.includes('find')) {
    toolContext.smart_match = matchListingsForUser(db, {
      lat: lat ?? currentUser?.lat ?? null,
      lng: lng ?? currentUser?.lng ?? null,
      role: currentUser?.role || 'consumer',
      dietary_preferences: currentUser?.dietary_preferences || [],
      userId: currentUser?.id || null,
      limit: 4
    });
  }
  if (lower.includes('nutri') || lower.includes('allergen') || lower.includes('calorie') || lower.includes('veg') || lower.includes('protein')) {
    toolContext.nutrilife = await answerNutritionQuestion(db, {
      question: q,
      dietaryPreference: (currentUser?.dietary_preferences || []).join(', '),
      userId: currentUser?.id || null
    });
  }

  if (Object.keys(toolContext).length === 0) {
    toolContext.smart_match = matchListingsForUser(db, {
      lat: lat ?? currentUser?.lat ?? null,
      lng: lng ?? currentUser?.lng ?? null,
      role: currentUser?.role || 'consumer',
      userId: currentUser?.id || null,
      limit: 3
    });
    toolContext.impact = getImpactAnalytics(db);
  }

  if (config.GEMINI_API_KEY) {
    try {
      const prompt = [
        'You are the Central BiteBridge AI Assistant. Use ONLY the verified live database facts below.',
        'Never invent metrics, prices, or nutritional values. Never count unverified orders as rescued meals.',
        `User role: ${currentUser?.role || 'guest'}. Question: ${q}`,
        `Live tool results: ${JSON.stringify(toolContext)}`
      ].join('\n');

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=${encodeURIComponent(config.GEMINI_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: 320, temperature: 0.2 }
          })
        }
      );
      if (resp.ok) {
        const data = await resp.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          logAiActivity(db, 'Central BiteBridge AI', 'CHAT_GEMINI', currentUser?.id || null, q.slice(0, 80), 'gemini-4-hydrogen', Date.now() - started);
          return { mode: 'gemini-4-hydrogen', reply: text.trim(), tools_used: Object.keys(toolContext) };
        }
      }
    } catch {
      // Fallback to deterministic synthesis below
    }
  }

  const lines = [];
  if (toolContext.smart_match) {
    const recs = toolContext.smart_match.recommendations;
    lines.push(toolContext.smart_match.summary_message);
    if (recs.length) {
      lines.push(`Top matches: ${recs.slice(0, 3).map((r) => `${r.title} (₹${r.price_per_serving}, ${r.available_servings} left, ${r.urgency.time_label} left)`).join('; ')}.`);
    }
  }
  if (toolContext.surplus_prediction) {
    lines.push(toolContext.surplus_prediction.actionable_suggestion);
  }
  if (toolContext.impact) {
    const v = toolContext.impact.verified_impact;
    lines.push(`Verified Platform Impact: ${v.verified_meals_rescued} meals rescued across ${v.verified_collections} verified OTP/QR collections (${toolContext.impact.estimated_impact.estimated_kg_saved} kg est. food saved).`);
  }
  if (toolContext.nutrilife) {
    lines.push(toolContext.nutrilife.answer);
  }

  logAiActivity(db, 'Central BiteBridge AI', 'CHAT_GROUNDED', currentUser?.id || null, q.slice(0, 80), Object.keys(toolContext).join(','), Date.now() - started);

  return {
    mode: 'grounded-coordinator',
    reply: lines.join(' '),
    tools_used: Object.keys(toolContext)
  };
}

/**
 * Returns real database-backed execution telemetry and per-agent chart series
 * for the AI Control Centre page. Never fabricates logs or execution states.
 */
function getAgentsTelemetry(db, options = {}) {
  const now = Date.now();
  const range = resolveRange(options.range || '30d', now);
  const agentFilter = String(options.agent || 'all').trim();
  const page = Math.max(1, Number(options.page) || 1);
  const limit = Math.min(25, Math.max(5, Number(options.limit) || 10));
  const offset = (page - 1) * limit;

  // Execution activity totals (from ai_agent_activity)
  let actWhere = 'WHERE 1=1';
  const actParams = [];
  if (range.startMs > 0) {
    actWhere += ' AND created_at >= ?';
    actParams.push(range.startMs);
  }
  if (agentFilter && agentFilter !== 'all') {
    actWhere += ' AND agent_name = ?';
    actParams.push(agentFilter);
  }

  const summary = db.prepare(`
    SELECT
      COUNT(*) AS total_executions,
      COALESCE(SUM(CASE WHEN LOWER(output_summary) LIKE 'error%' THEN 1 ELSE 0 END), 0) AS failed_executions,
      MAX(created_at) AS last_updated
    FROM ai_agent_activity
    ${actWhere}
  `).get(...actParams);

  const totalExec = Number(summary.total_executions);
  const failedExec = Number(summary.failed_executions);

  const logs = db.prepare(`
    SELECT id, agent_name, action, input_summary, output_summary, execution_ms, created_at
    FROM ai_agent_activity
    ${actWhere}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `).all(...actParams, limit, offset);

  const perAgentStats = db.prepare(`
    SELECT agent_name, COUNT(*) AS runs, MAX(created_at) AS last_run,
           ROUND(AVG(execution_ms), 1) AS avg_ms
    FROM ai_agent_activity
    ${range.startMs > 0 ? 'WHERE created_at >= ?' : ''}
    GROUP BY agent_name
  `).all(...(range.startMs > 0 ? [range.startMs] : []));

  const statsMap = new Map();
  for (const row of perAgentStats) statsMap.set(row.agent_name, row);

  // 1. Surplus Prediction chart series (provider_history + surplus_predictions)
  const historySeries = db.prepare(`
    SELECT day_of_week, meal_window, listed_servings, collected_servings,
           predicted_servings, provider_corrected_servings, recorded_at
    FROM provider_history
    ${range.startMs > 0 ? 'WHERE recorded_at >= ?' : ''}
    ORDER BY recorded_at ASC
    LIMIT 20
  `).all(...(range.startMs > 0 ? [range.startMs] : [])).map((h) => ({
    label: new Date(h.recorded_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    meal_window: h.meal_window,
    actual_surplus: Number(h.listed_servings),
    collected_servings: Number(h.collected_servings),
    predicted_surplus: h.predicted_servings != null ? Number(h.predicted_servings) : (h.provider_corrected_servings != null ? Number(h.provider_corrected_servings) : null)
  }));

  // 2. Smart Matching Agent data (food_listings + reservations)
  const activeMealsCount = db.prepare(`
    SELECT COUNT(*) AS cnt FROM food_listings
    WHERE safe_until > ? AND available_servings > 0
      AND status IN ('Available', 'Partially Reserved', 'Reserved', 'Confirmed')
  `).get(now).cnt;
  const matchCounts = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN status IN ('Pending', 'Reserved') THEN 1 ELSE 0 END), 0) AS pending_matches,
      COALESCE(SUM(CASE WHEN status IN ('Confirmed', 'Ready for Collection', 'Ready for Pickup') THEN 1 ELSE 0 END), 0) AS confirmed_matches,
      COALESCE(SUM(CASE WHEN status = 'Collected' THEN 1 ELSE 0 END), 0) AS completed_matches
    FROM reservations
    ${range.startMs > 0 ? 'WHERE created_at >= ?' : ''}
  `).get(...(range.startMs > 0 ? [range.startMs] : []));

  const distRows = db.prepare(`
    SELECT distance_km FROM reservations ${range.startMs > 0 ? 'WHERE created_at >= ?' : ''}
  `).all(...(range.startMs > 0 ? [range.startMs] : []));
  const distBuckets = { '< 1 km': 0, '1–3 km': 0, '3–5 km': 0, '> 5 km': 0, 'Unrecorded': 0 };
  for (const r of distRows) {
    if (r.distance_km == null) distBuckets.Unrecorded += 1;
    else if (r.distance_km < 1) distBuckets['< 1 km'] += 1;
    else if (r.distance_km <= 3) distBuckets['1–3 km'] += 1;
    else if (r.distance_km <= 5) distBuckets['3–5 km'] += 1;
    else distBuckets['> 5 km'] += 1;
  }

  // 3. Intelligent Alert Agent data (notifications)
  const alertSummary = db.prepare(`
    SELECT
      COUNT(*) AS generated,
      COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread
    FROM notifications
    ${range.startMs > 0 ? 'WHERE created_at >= ?' : ''}
  `).get(...(range.startMs > 0 ? [range.startMs] : []));
  const alertCategories = db.prepare(`
    SELECT type AS category, COUNT(*) AS cnt
    FROM notifications
    ${range.startMs > 0 ? 'WHERE created_at >= ?' : ''}
    GROUP BY type
    ORDER BY cnt DESC
    LIMIT 6
  `).all(...(range.startMs > 0 ? [range.startMs] : [])).map((r) => ({ category: r.category, count: Number(r.cnt) }));

  // 4. Impact Analytics Agent data
  const impact = getImpactAnalytics(db, { range: range.key });

  // 5. NutriLife Agent data (food_listings)
  const listingRows = db.prepare(`
    SELECT id, title, category, dietary_tags, ingredients, allergens, nutrition_info
    FROM food_listings
    ${range.startMs > 0 ? 'WHERE created_at >= ?' : ''}
  `).all(...(range.startMs > 0 ? [range.startMs] : []));
  let withIngredients = 0;
  let withNutrition = 0;
  let withAllergens = 0;
  const dietCatCounts = {};
  for (const l of listingRows) {
    const a = analyzeListingNutrition(l);
    if (a.has_verified_ingredients) withIngredients += 1;
    if (a.has_verified_nutrition) withNutrition += 1;
    if (a.potential_allergens !== null) withAllergens += 1;
    dietCatCounts[l.category] = (dietCatCounts[l.category] || 0) + 1;
  }

  const latestByAgent = (name) => db.prepare(`
    SELECT action, input_summary, output_summary, execution_ms, created_at
    FROM ai_agent_activity WHERE agent_name = ?
    ORDER BY created_at DESC LIMIT 1
  `).get(name) || null;

  const agentDefs = [
    { id: 'surplus-prediction', name: 'Surplus Prediction Agent', purpose: 'Forecasts kitchen surplus using weekday, meal-window, and provider correction history.' },
    { id: 'smart-matching', name: 'Smart Matching Agent', purpose: 'Ranks active non-expired meals by proximity, urgency, affordability, and dietary fit.' },
    { id: 'urgency-alert', name: 'Intelligent Alert Agent', purpose: 'Classifies deadlines, dispatches expiry/pickup alerts, and blocks expired reservations.' },
    { id: 'impact-analytics', name: 'Impact Analytics Agent', purpose: 'Aggregates strictly verified OTP/QR collections into rescued meals and environmental estimates.' },
    { id: 'nutrilife', name: 'NutriLife Agent', purpose: 'Screens verified ingredients/allergens and answers nutrition queries without inventing values.' }
  ].map((def) => {
    const st = statsMap.get(def.name);
    const latest = latestByAgent(def.name);
    return {
      ...def,
      executions: st ? Number(st.runs) : 0,
      avg_ms: st ? Number(st.avg_ms) : null,
      last_run: latest ? latest.created_at : null,
      latest_status: latest ? (String(latest.output_summary).toLowerCase().startsWith('error') ? 'Error' : 'Success') : 'No Executions Recorded',
      latest_action: latest ? latest.action : null,
      latest_input: latest ? latest.input_summary : null,
      latest_output: latest ? latest.output_summary : null
    };
  });

  return {
    range: range.key,
    freshness_timestamp: now,
    activity_summary: {
      total_executions: totalExec,
      successful_executions: Math.max(0, totalExec - failedExec),
      failed_executions: failedExec,
      running_executions: 0,
      last_updated: summary.last_updated || null
    },
    agents: agentDefs,
    pagination: {
      page,
      limit,
      total_logs: totalExec,
      total_pages: Math.max(1, Math.ceil(totalExec / limit))
    },
    logs,
    visualizations: {
      surplus_prediction: {
        series: historySeries
      },
      smart_matching: {
        available_meals: activeMealsCount,
        pending_matches: Number(matchCounts.pending_matches),
        confirmed_matches: Number(matchCounts.confirmed_matches),
        completed_matches: Number(matchCounts.completed_matches),
        distance_distribution: Object.entries(distBuckets).map(([label, count]) => ({ label, count }))
      },
      intelligent_alert: {
        alerts_generated: Number(alertSummary.generated),
        alerts_delivered: Number(alertSummary.generated),
        unread_alerts: Number(alertSummary.unread),
        categories: alertCategories
      },
      impact_analytics: {
        verified_meals_rescued: impact.verified_impact.verified_meals_rescued,
        completed_collections: impact.verified_impact.verified_collections,
        estimated_kg_saved: impact.estimated_impact.estimated_kg_saved
      },
      nutrilife: {
        meals_analyzed: listingRows.length,
        with_verified_ingredients: withIngredients,
        with_verified_nutrition: withNutrition,
        with_allergen_data: withAllergens,
        dietary_categories: Object.entries(dietCatCounts).map(([category, count]) => ({ category, count }))
      }
    }
  };
}

module.exports = {
  getCoordinatorOverview,
  handleCentralAiChat,
  getAgentsTelemetry,
  matchListingsForUser
};
