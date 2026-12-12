'use strict';

const { requireRole } = require('../middleware/auth');
const { readJsonBody, sendJson } = require('../middleware/http');
const { parseOptionalCoord, cleanText } = require('../utils/validation');
const { predictSurplusForProvider, saveProviderCorrection } = require('../agents/surplusPrediction');
const { matchListingsForUser } = require('../agents/smartMatching');
const { scanAndDispatchUrgentAlerts } = require('../agents/urgencyAlert');
const { getImpactAnalytics } = require('../agents/impactAnalytics');
const { answerNutritionQuestion } = require('../agents/nutrilife');
const { getCoordinatorOverview, handleCentralAiChat, getAgentsTelemetry } = require('../agents/coordinator');
const { syncExpiredRecords } = require('../db/database');

async function aiOverview(req, res, db, currentUser) {
  syncExpiredRecords(db);
  sendJson(res, 200, getCoordinatorOverview(db, currentUser));
}

async function aiTelemetry(req, res, db, _currentUser, query) {
  syncExpiredRecords(db);
  sendJson(res, 200, getAgentsTelemetry(db, {
    range: cleanText(query.get('range'), 20) || '30d',
    agent: cleanText(query.get('agent'), 60) || 'all',
    page: query.get('page') || 1,
    limit: query.get('limit') || 10
  }));
}

async function aiSurplusPrediction(req, res, db, currentUser, query) {
  requireRole(currentUser, ['provider', 'admin']);
  const providerId = currentUser.role === 'admin' && query.get('providerId')
    ? Number(query.get('providerId'))
    : currentUser.id;
  const result = predictSurplusForProvider(db, providerId, {
    day_of_week: query.get('day_of_week'),
    meal_window: query.get('meal_window')
  });
  sendJson(res, 200, result);
}

async function aiSurplusCorrect(req, res, db, currentUser) {
  requireRole(currentUser, ['provider', 'admin']);
  const body = await readJsonBody(req);
  const providerId = currentUser.role === 'admin' && body.provider_id
    ? Number(body.provider_id)
    : currentUser.id;
  const updated = saveProviderCorrection(db, providerId, body);
  sendJson(res, 200, updated);
}

async function aiMatch(req, res, db, currentUser, query) {
  syncExpiredRecords(db);
  const lat = parseOptionalCoord(query.get('lat'), -90, 90) ?? currentUser?.lat ?? null;
  const lng = parseOptionalCoord(query.get('lng'), -180, 180) ?? currentUser?.lng ?? null;
  const result = matchListingsForUser(db, {
    lat: Number.isNaN(lat) ? null : lat,
    lng: Number.isNaN(lng) ? null : lng,
    maxPrice: query.get('maxPrice'),
    maxKm: query.get('maxKm'),
    diet: cleanText(query.get('diet'), 30),
    role: currentUser?.role || 'consumer',
    dietary_preferences: currentUser?.dietary_preferences || [],
    userId: currentUser?.id || null,
    limit: query.get('limit') || 6
  });
  sendJson(res, 200, result);
}

async function aiUrgencyScan(req, res, db, currentUser) {
  syncExpiredRecords(db);
  sendJson(res, 200, scanAndDispatchUrgentAlerts(db, currentUser?.id || null));
}

async function aiImpact(req, res, db, _currentUser, query) {
  syncExpiredRecords(db);
  const providerId = query.get('providerId') ? Number(query.get('providerId')) : null;
  const ngoId = query.get('ngoId') ? Number(query.get('ngoId')) : null;
  sendJson(res, 200, getImpactAnalytics(db, {
    providerId,
    ngoId,
    range: cleanText(query.get('range'), 20) || 'all',
    granularity: cleanText(query.get('granularity'), 20) || 'daily'
  }));
}

async function aiImpactExport(req, res, db, _currentUser, query) {
  syncExpiredRecords(db);
  const data = getImpactAnalytics(db, {
    range: cleanText(query.get('range'), 20) || 'all',
    granularity: cleanText(query.get('granularity'), 20) || 'daily'
  });
  const lines = [
    'Section,Label,Meals Rescued,Estimated Weight (kg),Collections',
    `Summary,Total Verified (${data.range}),${data.verified_impact.verified_meals_rescued},${data.estimated_impact.estimated_kg_saved},${data.verified_impact.verified_collections}`
  ];
  for (const pt of data.trend_series) {
    lines.push(`Trend,${JSON.stringify(pt.label)},${pt.meals_rescued},${pt.estimated_kg_saved},${pt.collections}`);
  }
  for (const c of data.category_distribution) {
    lines.push(`Category,${JSON.stringify(c.category)},${c.meals},,${c.collections}`);
  }
  for (const p of data.provider_contribution) {
    lines.push(`Provider,${JSON.stringify(p.label)},${p.meals},${p.kg_saved},${p.collections}`);
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="bitebridge-impact-${data.range}.csv"`);
  res.end(lines.join('\r\n'));
}

async function aiNutrilifeAsk(req, res, db, currentUser) {
  const body = await readJsonBody(req);
  const result = await answerNutritionQuestion(db, {
    listingId: body.listing_id,
    question: body.question,
    dietaryPreference: body.dietary_preference || (currentUser?.dietary_preferences || []).join(', '),
    userId: currentUser?.id || null
  });
  sendJson(res, 200, result);
}

async function aiChat(req, res, db, currentUser) {
  const body = await readJsonBody(req);
  const lat = parseOptionalCoord(body.lat, -90, 90);
  const lng = parseOptionalCoord(body.lng, -180, 180);
  const result = await handleCentralAiChat(db, {
    message: body.message,
    currentUser,
    lat: Number.isNaN(lat) ? null : lat,
    lng: Number.isNaN(lng) ? null : lng
  });
  sendJson(res, 200, result);
}

module.exports = {
  aiOverview,
  aiTelemetry,
  aiSurplusPrediction,
  aiSurplusCorrect,
  aiMatch,
  aiUrgencyScan,
  aiImpact,
  aiImpactExport,
  aiNutrilifeAsk,
  aiChat
};
