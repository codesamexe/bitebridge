'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Lightweight .env file loader (avoids external dependencies).
 * Does not override already-set process.env variables.
 */
function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env'));

function resolvePath(relOrAbs, fallback) {
  const target = relOrAbs || fallback;
  return path.isAbsolute(target) ? target : path.resolve(ROOT_DIR, target);
}

const DATA_DIR = path.join(ROOT_DIR, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

function getOrCreateSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  const secretFile = path.join(DATA_DIR, '.session_secret');
  if (fs.existsSync(secretFile)) {
    const stored = fs.readFileSync(secretFile, 'utf8').trim();
    if (stored.length >= 32) return stored;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  return generated;
}

const UPLOAD_DIR = resolvePath(process.env.UPLOAD_DIR, './data/uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  PUBLIC_DIR: path.join(ROOT_DIR, 'public'),
  UPLOAD_DIR,
  DB_PATH: resolvePath(process.env.DB_PATH, './data/bitebridge.sqlite'),
  PORT: Number(process.env.PORT || 3000),
  HOST: process.env.HOST || '127.0.0.1',
  NODE_ENV: process.env.NODE_ENV || 'development',
  SESSION_SECRET: getOrCreateSessionSecret(),
  SESSION_TTL_MS: 7 * 24 * 60 * 60 * 1000,
  PASSWORD_RESET_TTL_MS: 15 * 60 * 1000,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  AUTO_SEED_DEMO: String(process.env.AUTO_SEED_DEMO || 'false').toLowerCase() === 'true',
  ALLOW_DEV_RESET_PREVIEW: String(process.env.ALLOW_DEV_RESET_PREVIEW || 'true').toLowerCase() === 'true',
  MAX_UPLOAD_BYTES: 3 * 1024 * 1024,
  FAIR_ORDER_LIMIT: 5,
  DELIVERY_BASE_INR: 10,
  DELIVERY_PER_KM_INR: 8
};
