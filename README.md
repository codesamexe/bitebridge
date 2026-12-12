# BiteBridge – AI-Powered Affordable Surplus Food Rescue & Redistribution Platform

BiteBridge connects food providers (hostels, messes, restaurants, catering kitchens, and events) with nearby consumers seeking affordable meals and verified NGOs for free surplus redistribution.

## Tech Stack
- **Runtime & Backend:** Node.js (`>= 22.5`, tested on `v26.13.1`) native `node:http` REST API with zero external npm runtime dependencies.
- **Database:** Built-in SQLite (`node:sqlite` `DatabaseSync`) with WAL mode, foreign keys, check constraints, and `BEGIN IMMEDIATE` atomic transaction locking.
- **Frontend:** Vanilla HTML5, CSS3 (responsive + light/dark mode), and ES Modules (`public/index.html`, `public/css/styles.css`, `public/js/**`).

## Quick Start
```bash
# 1. Optional: Seed clearly-labeled demonstration accounts & listings
npm run seed

# 2. Start the BiteBridge server (default http://127.0.0.1:3000)
npm start

# 3. Run automated integration tests
npm test
```

## Environment Variables
Copy `.env.example` to `.env` if customizing settings:
- `PORT` (default `3000`)
- `HOST` (default `127.0.0.1`)
- `SESSION_SECRET` (auto-generated and stored in `data/.session_secret` if unset)
- `DB_PATH` (default `./data/bitebridge.sqlite`)
- `UPLOAD_DIR` (default `./data/uploads`)
- `GEMINI_API_KEY` (optional; enables Gemini-backed NutriLife answers when provided, otherwise uses the built-in grounded rule engine)
- `AUTO_SEED_DEMO` (`true`/`false`, default `false`)

## Seeded Demo Credentials (`npm run seed`)
- **Food Provider:** `provider@bitebridge.demo` / `DemoUser@2026`
- **Consumer:** `consumer@bitebridge.demo` / `DemoUser@2026`
- **NGO:** `ngo@bitebridge.demo` / `DemoUser@2026`
- **Administrator:** `admin@bitebridge.demo` / `DemoAdmin@2026`
