'use strict';

const EARTH_RADIUS_KM = 6371;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Computes great-circle distance in km between two lat/lng points.
 */
function haversineKm(a, b) {
  if (!a || !b || !isFiniteCoord(a.lat) || !isFiniteCoord(a.lng) || !isFiniteCoord(b.lat) || !isFiniteCoord(b.lng)) {
    return null;
  }
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const q = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return Math.round(2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(q)) * 100) / 100;
}

function isFiniteCoord(v) {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 180;
}

function parseOptionalCoord(val, min, max) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) return NaN;
  return n;
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && email.length <= 160;
}

function isValidPhone(phone) {
  if (!phone) return true;
  return typeof phone === 'string' && /^[+\d][\d\s-]{6,18}$/.test(phone.trim());
}

function safeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function cleanText(val, maxLen = 500) {
  if (val === undefined || val === null) return '';
  return String(val).trim().slice(0, maxLen);
}

/**
 * Estimates meal weight in kg from quantity_text (e.g. "5 kg", "1500 g", "10 plates")
 * or falls back to 0.35 kg per serving as a documented standard estimate.
 */
function parseWeightKg(qtyText, totalServings) {
  const txt = String(qtyText || '').toLowerCase();
  const kgMatch = txt.match(/(\d+(?:\.\d+)?)\s*kg\b/);
  if (kgMatch) {
    const val = Number(kgMatch[1]);
    if (Number.isFinite(val) && val > 0 && val <= 5000) return Math.round(val * 100) / 100;
  }
  const gMatch = txt.match(/(\d+(?:\.\d+)?)\s*(?:g|gm|grams?)\b/);
  if (gMatch) {
    const val = Number(gMatch[1]) / 1000;
    if (Number.isFinite(val) && val > 0 && val <= 5000) return Math.round(val * 100) / 100;
  }
  const servings = Math.max(1, Number(totalServings) || 1);
  return Math.round(servings * 0.35 * 100) / 100;
}

function getMealWindow(timestampMs) {
  const hr = new Date(timestampMs).getHours();
  if (hr < 11) return 'breakfast';
  if (hr < 15) return 'lunch';
  if (hr < 19) return 'snacks';
  return 'dinner';
}

module.exports = {
  haversineKm,
  parseOptionalCoord,
  isValidEmail,
  isValidPhone,
  safeJsonParse,
  cleanText,
  parseWeightKg,
  getMealWindow
};
