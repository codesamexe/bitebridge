'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('../src/db/database');
const { hashPassword } = require('../src/middleware/auth');
const { createAppServer } = require('../src/server');

async function startTestServer() {
  const db = createDatabase(':memory:');
  const server = createAppServer(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { db, server, baseUrl };
}

async function reqJson(baseUrl, path, { method = 'GET', body = null, token = null } = {}) {
  const headers = {};
  if (body !== null) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('BiteBridge End-to-End Platform, Lifecycle, Concurrency, RBAC & All 5 AI Agents', async (t) => {
  const { db, server, baseUrl } = await startTestServer();
  t.after(() => {
    server.close();
    db.close();
  });

  // 1. Register users & block public admin self-registration
  const badAdmin = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Bad', email: 'bad@test.com', password: 'password123', role: 'admin' }
  });
  assert.equal(badAdmin.status, 400);

  const provReg = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Chef Priya',
      email: 'priya@kitchen.test',
      phone: '+91 98000 11111',
      password: 'password123',
      role: 'provider',
      organization_name: 'Priya Hostel Mess',
      address: 'Indiranagar, Bengaluru',
      lat: 12.9716,
      lng: 77.5946
    }
  });
  assert.equal(provReg.status, 201);
  const provToken = provReg.data.token;

  const consReg = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Rohan Student',
      email: 'rohan@student.test',
      phone: '+91 98000 22222',
      password: 'password123',
      role: 'consumer',
      address: '100ft Road, Bengaluru',
      lat: 12.975,
      lng: 77.599,
      dietary_preferences: ['Veg']
    }
  });
  assert.equal(consReg.status, 201);
  const consToken = consReg.data.token;

  const cons2Reg = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Ananya',
      email: 'ananya@student.test',
      password: 'password123',
      role: 'consumer'
    }
  });
  assert.equal(cons2Reg.status, 201);
  const cons2Token = cons2Reg.data.token;

  const ngoReg = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Care NGO',
      email: 'care@ngo.test',
      password: 'password123',
      role: 'ngo',
      organization_name: 'Care Food Rescue',
      registration_number: 'KA-NGO-2026-01',
      service_area: 'Bengaluru',
      lat: 12.969,
      lng: 77.592
    }
  });
  assert.equal(ngoReg.status, 201);
  assert.equal(ngoReg.data.user.is_verified, false, 'New NGO must start unverified pending admin review');
  const ngoToken = ngoReg.data.token;

  // Create Admin directly in DB & login
  const now = Date.now();
  db.prepare(`
    INSERT INTO users (name, email, password_hash, role, is_verified, is_active, created_at, updated_at)
    VALUES ('Sys Admin', 'admin@bitebridge.test', ?, 'admin', 1, 1, ?, ?)
  `).run(hashPassword('AdminPass@2026'), now, now);
  const adminLogin = await reqJson(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@bitebridge.test', password: 'AdminPass@2026' }
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  // 2. RBAC checks: Consumer cannot create listing; consumer cannot view admin overview
  const forbiddenList = await reqJson(baseUrl, '/api/listings', {
    method: 'POST',
    token: consToken,
    body: { title: 'Hack' }
  });
  assert.equal(forbiddenList.status, 403);

  const forbiddenAdmin = await reqJson(baseUrl, '/api/admin/overview', { token: consToken });
  assert.equal(forbiddenAdmin.status, 403);

  // 3. Provider creates a high-urgency meal listing (40 mins remaining, 4 servings)
  const createMeal = await reqJson(baseUrl, '/api/listings', {
    method: 'POST',
    token: provToken,
    body: {
      listing_type: 'sell',
      title: 'Paneer Pulao Combo',
      description: 'Fresh surplus dinner trays',
      category: 'Veg',
      quantity_text: '2 kg',
      total_servings: 4,
      price_per_serving: 35,
      prepared_at: now - 30 * 60 * 1000,
      safe_until: now + 40 * 60 * 1000,
      pickup_address: 'Indiranagar, Bengaluru',
      lat: 12.9716,
      lng: 77.5946,
      ingredients: 'Basmati rice, paneer, curd, ghee, spices',
      pickup_available: true,
      delivery_available: false
    }
  });
  assert.equal(createMeal.status, 201);
  const mealId = createMeal.data.listing.id;
  assert.equal(createMeal.data.listing.urgency.level, 'High Urgency');
  assert.deepEqual(createMeal.data.listing.nutrilife.potential_allergens, ['Dairy']);
  assert.equal(createMeal.data.listing.nutrilife.has_verified_nutrition, false);

  // Verify Urgency & Alert Agent dispatched a notification to nearby consumer
  const consNotifs = await reqJson(baseUrl, '/api/notifications', { token: consToken });
  assert.equal(consNotifs.status, 200);
  assert.ok(consNotifs.data.notifications.length >= 1);

  // 4. Smart Food Matching Agent returns ranked recommendation with reasons
  const matchRes = await reqJson(baseUrl, '/api/ai/match?lat=12.975&lng=77.599', { token: consToken });
  assert.equal(matchRes.status, 200);
  assert.equal(matchRes.data.recommendations[0].listing_id, mealId);
  assert.ok(matchRes.data.recommendations[0].match_score > 60);
  assert.ok(matchRes.data.recommendations[0].reasons.length > 0);

  // 5. NutriLife Q&A answers honestly without fabricating nutrition numbers
  const nutriRes = await reqJson(baseUrl, '/api/ai/nutrilife/ask', {
    method: 'POST',
    body: { listing_id: mealId, question: 'How many calories and allergens are in this meal?' }
  });
  assert.equal(nutriRes.status, 200);
  assert.match(nutriRes.data.answer, /Dairy/i);
  assert.match(nutriRes.data.answer, /not entered|not guess/i);

  // 6. Concurrent reservation race condition test: 3 concurrent requests for 2 servings each on 4 available
  const [c1, c2, c3] = await Promise.all([
    reqJson(baseUrl, '/api/reservations', {
      method: 'POST',
      token: consToken,
      body: { listing_id: mealId, quantity: 2, fulfillment_mode: 'Self-pickup' }
    }),
    reqJson(baseUrl, '/api/reservations', {
      method: 'POST',
      token: cons2Token,
      body: { listing_id: mealId, quantity: 2, fulfillment_mode: 'Self-pickup' }
    }),
    reqJson(baseUrl, '/api/reservations', {
      method: 'POST',
      token: consToken,
      body: { listing_id: mealId, quantity: 2, fulfillment_mode: 'Self-pickup' }
    })
  ]);
  const successes = [c1, c2, c3].filter((r) => r.status === 201);
  const conflicts = [c1, c2, c3].filter((r) => r.status === 409);
  assert.equal(successes.length, 2, 'Exactly 2 reservations of 2 servings should succeed on 4 total');
  assert.equal(conflicts.length, 1, 'The 3rd concurrent reservation must be rejected to prevent overselling');

  // Verify Impact Analytics does NOT count uncollected Reserved orders yet!
  const impactBefore = await reqJson(baseUrl, '/api/ai/impact');
  assert.equal(impactBefore.data.verified_impact.verified_meals_rescued, 0);

  // Consumer 2 cancels their reservation -> stock restores to 2 servings
  const res2Id = successes[1].data.reservation.id;
  const cancelRes = await reqJson(baseUrl, `/api/reservations/${res2Id}/status`, {
    method: 'PATCH',
    token: successes[1].data.reservation.consumer_id === cons2Reg.data.user.id ? cons2Token : consToken,
    body: { status: 'Cancelled' }
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.data.reservation.status, 'Cancelled');

  const afterCancelListing = await reqJson(baseUrl, `/api/listings/${mealId}`);
  assert.equal(afterCancelListing.data.listing.available_servings, 2);
  assert.equal(afterCancelListing.data.listing.status, 'Partially Reserved');

  // 7. Complete reservation lifecycle: Pending -> Confirmed -> Ready for Collection -> Collected (OTP)
  const res1 = successes[0].data.reservation;
  assert.equal(res1.status, 'Pending');
  const confirmRes = await reqJson(baseUrl, `/api/reservations/${res1.id}/status`, {
    method: 'PATCH',
    token: provToken,
    body: { status: 'Confirmed' }
  });
  assert.equal(confirmRes.status, 200);

  const readyRes = await reqJson(baseUrl, `/api/reservations/${res1.id}/status`, {
    method: 'PATCH',
    token: provToken,
    body: { status: 'Ready for Collection' }
  });
  assert.equal(readyRes.status, 200);
  assert.equal(readyRes.data.reservation.status, 'Ready for Collection');

  // Wrong OTP must fail
  const badOtp = await reqJson(baseUrl, `/api/reservations/${res1.id}/status`, {
    method: 'PATCH',
    token: provToken,
    body: { status: 'Collected', verification_code: '000000' }
  });
  assert.equal(badOtp.status, 400);

  // Correct OTP succeeds & updates Impact Analytics
  const collectRes = await reqJson(baseUrl, `/api/reservations/${res1.id}/status`, {
    method: 'PATCH',
    token: provToken,
    body: { status: 'Collected', verification_code: res1.verification_code }
  });
  assert.equal(collectRes.status, 200);
  assert.equal(collectRes.data.reservation.status, 'Collected');

  // Duplicate collection attempt must be rejected
  const dupCollect = await reqJson(baseUrl, `/api/reservations/${res1.id}/status`, {
    method: 'PATCH',
    token: provToken,
    body: { status: 'Collected', verification_code: res1.verification_code }
  });
  assert.equal(dupCollect.status, 409);

  const impactAfterRes = await reqJson(baseUrl, '/api/ai/impact');
  assert.equal(impactAfterRes.data.verified_impact.verified_meals_rescued, 2);
  assert.equal(impactAfterRes.data.verified_impact.consumer_meals_rescued, 2);

  // 8. Expired listing cannot be reserved
  db.prepare(`
    INSERT INTO food_listings (
      provider_id, listing_type, title, category, quantity_text, total_servings, available_servings,
      price_per_serving, prepared_at, safe_until, pickup_address, status, created_at, updated_at
    ) VALUES (?, 'sell', 'Expired Soup', 'Veg', '2 kg', 5, 5, 20, ?, ?, 'Indiranagar', 'Available', ?, ?)
  `).run(provReg.data.user.id, now - 5 * 3600 * 1000, now - 1000, now, now);
  const expRow = db.prepare(`SELECT id FROM food_listings WHERE title = 'Expired Soup'`).get();

  const tryExpired = await reqJson(baseUrl, '/api/reservations', {
    method: 'POST',
    token: consToken,
    body: { listing_id: expRow.id, quantity: 1, fulfillment_mode: 'Self-pickup' }
  });
  assert.equal(tryExpired.status, 409);

  // 9. NGO Donation Workflow: Provider creates donation -> NGO accepts -> Provider marks Ready -> Collect via OTP
  const createDon = await reqJson(baseUrl, '/api/listings', {
    method: 'POST',
    token: provToken,
    body: {
      listing_type: 'donate',
      title: 'Wedding Surplus Rice & Dal',
      category: 'Veg',
      quantity_text: '10 kg',
      total_servings: 25,
      prepared_at: now - 20 * 60 * 1000,
      safe_until: now + 120 * 60 * 1000,
      pickup_address: 'Indiranagar Hall',
      pickup_available: true
    }
  });
  assert.equal(createDon.status, 201);

  const ngoDons = await reqJson(baseUrl, '/api/donations', { token: ngoToken });
  assert.equal(ngoDons.status, 200);
  const donId = ngoDons.data.donations[0].id;

  // Unverified NGO must be blocked from accepting donations until Admin verifies them
  const unverifiedAccept = await reqJson(baseUrl, `/api/donations/${donId}/accept`, {
    method: 'POST',
    token: ngoToken,
    body: { notes: 'Attempting before verification' }
  });
  assert.equal(unverifiedAccept.status, 403);

  // Admin verifies NGO
  const verifyNgo = await reqJson(baseUrl, `/api/admin/users/${ngoReg.data.user.id}`, {
    method: 'PATCH',
    token: adminToken,
    body: { is_verified: true }
  });
  assert.equal(verifyNgo.status, 200);
  assert.equal(verifyNgo.data.user.is_verified, true);

  const acceptDon = await reqJson(baseUrl, `/api/donations/${donId}/accept`, {
    method: 'POST',
    token: ngoToken,
    body: { notes: 'Van arriving in 20 mins' }
  });
  assert.equal(acceptDon.status, 200);
  assert.equal(acceptDon.data.donation.status, 'Confirmed');
  const donOtp = acceptDon.data.donation.verification_code;

  const donReady = await reqJson(baseUrl, `/api/donations/${donId}/status`, {
    method: 'PATCH',
    token: provToken,
    body: { status: 'Ready for Collection' }
  });
  assert.equal(donReady.status, 200);
  assert.equal(donReady.data.donation.status, 'Ready for Collection');

  const donCollect = await reqJson(baseUrl, `/api/donations/${donId}/status`, {
    method: 'PATCH',
    token: provToken,
    body: { status: 'Collected', verification_code: donOtp }
  });
  assert.equal(donCollect.status, 200);
  assert.equal(donCollect.data.donation.status, 'Collected');

  const impactAfterDon = await reqJson(baseUrl, '/api/ai/impact');
  assert.equal(impactAfterDon.data.verified_impact.verified_meals_rescued, 27);
  assert.equal(impactAfterDon.data.verified_impact.ngo_meals_donated, 25);

  // 10. Surplus Prediction Agent & Provider Correction Feedback
  const pred1 = await reqJson(baseUrl, '/api/ai/surplus-prediction', { token: provToken });
  assert.equal(pred1.status, 200);
  assert.ok(pred1.data.sample_count >= 1);

  const corr = await reqJson(baseUrl, '/api/ai/surplus-prediction/correct', {
    method: 'POST',
    token: provToken,
    body: {
      day_of_week: pred1.data.day_of_week,
      meal_window: pred1.data.meal_window,
      corrected_servings: 18,
      note: 'Adjusted for weekend demand'
    }
  });
  assert.equal(corr.status, 200);
  assert.equal(corr.data.provider_adjusted_servings, 18);

  // 11. Reports & Admin Overview
  const repCreate = await reqJson(baseUrl, '/api/reports', {
    method: 'POST',
    token: consToken,
    body: { category: 'Pickup / Timing Issue', description: 'Delay at pickup counter by 10 mins', listing_id: mealId }
  });
  assert.equal(repCreate.status, 201);

  const admOv = await reqJson(baseUrl, '/api/admin/overview', { token: adminToken });
  assert.equal(admOv.status, 200);
  assert.equal(admOv.data.reports.length, 1);
  assert.ok(admOv.data.audit_logs.length >= 5);

  const repResolve = await reqJson(baseUrl, `/api/reports/${repCreate.data.report.id}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'Resolved', admin_notes: 'Spoke with mess manager.' }
  });
  assert.equal(repResolve.status, 200);
  assert.equal(repResolve.data.report.status, 'Resolved');
});

test('Image upload, Listing Edit/Delete, Cross-User Ownership, and Empty History Surplus Prediction', async (t) => {
  const { db, server, baseUrl } = await startTestServer();
  t.after(() => {
    server.close();
    db.close();
  });

  const p1 = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'P1', email: 'p1@test.com', password: 'password123', role: 'provider', organization_name: 'Kitchen 1' }
  });
  const p2 = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'P2', email: 'p2@test.com', password: 'password123', role: 'provider', organization_name: 'Kitchen 2' }
  });

  // Insufficient data check for brand-new provider
  const emptyPred = await reqJson(baseUrl, '/api/ai/surplus-prediction', { token: p1.data.token });
  assert.equal(emptyPred.status, 200);
  assert.equal(emptyPred.data.predicted_servings, null);
  assert.equal(emptyPred.data.confidence_label, 'Insufficient Data');

  // Multipart PNG upload (valid 1x1 PNG magic header)
  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
  ]);
  const form = new FormData();
  form.append('image', new Blob([pngBytes], { type: 'image/png' }), 'meal.png');
  const upRes = await fetch(`${baseUrl}/api/uploads/image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${p1.data.token}` },
    body: form
  });
  assert.equal(upRes.status, 201);
  const upJson = await upRes.json();
  assert.match(upJson.url, /^\/uploads\/.*\.png$/);

  const now = Date.now();
  const created = await reqJson(baseUrl, '/api/listings', {
    method: 'POST',
    token: p1.data.token,
    body: {
      listing_type: 'sell',
      title: 'Chapati Sabzi',
      category: 'Veg',
      quantity_text: '3 kg',
      total_servings: 8,
      price_per_serving: 25,
      prepared_at: now - 10 * 60 * 1000,
      safe_until: now + 120 * 60 * 1000,
      pickup_address: 'MG Road',
      image_url: upJson.url
    }
  });
  assert.equal(created.status, 201);
  const lid = created.data.listing.id;

  // P2 cannot edit or delete P1's listing
  const p2Edit = await reqJson(baseUrl, `/api/listings/${lid}`, {
    method: 'PATCH',
    token: p2.data.token,
    body: { title: 'Tampered' }
  });
  assert.equal(p2Edit.status, 403);

  const p2Del = await reqJson(baseUrl, `/api/listings/${lid}`, {
    method: 'DELETE',
    token: p2.data.token
  });
  assert.equal(p2Del.status, 403);

  // P1 edits & deletes own listing
  const p1Edit = await reqJson(baseUrl, `/api/listings/${lid}`, {
    method: 'PATCH',
    token: p1.data.token,
    body: { available_servings: 6, price_per_serving: 20 }
  });
  assert.equal(p1Edit.status, 200);
  assert.equal(p1Edit.data.listing.available_servings, 6);

  const p1Del = await reqJson(baseUrl, `/api/listings/${lid}`, {
    method: 'DELETE',
    token: p1.data.token
  });
  assert.equal(p1Del.status, 200);
});

test('Phase 2: Password Reset, Profile Update, Central AI Chat, Activity Logs & Rate Limiting', async (t) => {
  const db = createDatabase(':memory:');
  const server = createAppServer(db, { authRateLimitMax: 15 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    server.close();
    db.close();
  });

  // 1. Register consumer & update profile
  const reg = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Megha', email: 'megha@test.com', password: 'oldpassword', role: 'consumer' }
  });
  assert.equal(reg.status, 201);

  const profUpd = await reqJson(baseUrl, '/api/auth/profile', {
    method: 'PATCH',
    token: reg.data.token,
    body: { name: 'Megha R', address: 'Jayanagar, Bengaluru', dietary_preferences: ['Vegan'] }
  });
  assert.equal(profUpd.status, 200);
  assert.equal(profUpd.data.user.name, 'Megha R');
  assert.deepEqual(profUpd.data.user.dietary_preferences, ['Vegan']);

  // 2. Forgot & reset password flow
  const forgot = await reqJson(baseUrl, '/api/auth/forgot-password', {
    method: 'POST',
    body: { email: 'megha@test.com' }
  });
  assert.equal(forgot.status, 200);
  assert.ok(forgot.data.dev_reset_code);

  const reset = await reqJson(baseUrl, '/api/auth/reset-password', {
    method: 'POST',
    body: { email: 'megha@test.com', code: forgot.data.dev_reset_code, new_password: 'newpassword123' }
  });
  assert.equal(reset.status, 200);

  // Old token invalidated, old password fails, new password succeeds
  const oldMe = await reqJson(baseUrl, '/api/auth/me', { token: reg.data.token });
  assert.equal(oldMe.data.user, null);

  const badLogin = await reqJson(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'megha@test.com', password: 'oldpassword' }
  });
  assert.equal(badLogin.status, 401);

  const goodLogin = await reqJson(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'megha@test.com', password: 'newpassword123' }
  });
  assert.equal(goodLogin.status, 200);

  // 3. Central AI Chat & AI Agent Activity logging
  const chat = await reqJson(baseUrl, '/api/ai/chat', {
    method: 'POST',
    token: goodLogin.data.token,
    body: { message: 'Show verified impact stats and any nearby vegan meals' }
  });
  assert.equal(chat.status, 200);
  assert.ok(chat.data.reply.length > 10);

  const overview = await reqJson(baseUrl, '/api/ai/overview', { token: goodLogin.data.token });
  assert.equal(overview.status, 200);
  assert.ok(overview.data.recent_activity.length >= 2);
});

test('Hamburger Menu & Account Panel Auth Scenarios (Guest, Consumer, Provider, NGO, Refresh, Logout)', async (t) => {
  const db = createDatabase(':memory:');
  const server = createAppServer(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    server.close();
    db.close();
  });

  // 1. Verify HTML & accountDrawer module are served cleanly
  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /id="menu-toggle"/);
  assert.match(html, /id="account-drawer"/);
  assert.match(html, /id="account-backdrop"/);

  const drawerJsRes = await fetch(`${baseUrl}/js/views/accountDrawer.js`);
  assert.equal(drawerJsRes.status, 200);

  // Scenario A: Guest check
  const guestMe = await reqJson(baseUrl, '/api/auth/me');
  assert.equal(guestMe.status, 200);
  assert.equal(guestMe.data.user, null);

  // Register Consumer, Provider, NGO
  const regConsumer = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Asha Rao', email: 'asha@test.com', phone: '+91 98111 22334', password: 'password123', role: 'consumer' }
  });
  const regProvider = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Chef Dev', email: 'dev@kitchen.test', password: 'password123', role: 'provider', organization_name: 'Dev Tiffins' }
  });
  const regNgo = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Seva Trust', email: 'seva@ngo.test', password: 'password123', role: 'ngo', organization_name: 'Seva Food Relief' }
  });

  // Scenario B & F: Consumer session + refresh restoration without sensitive fields
  const consMe = await reqJson(baseUrl, '/api/auth/me', { token: regConsumer.data.token });
  assert.equal(consMe.data.user.name, 'Asha Rao');
  assert.equal(consMe.data.user.role, 'consumer');
  assert.equal(consMe.data.user.password_hash, undefined);

  // Scenario C: Provider profile & role
  const provMe = await reqJson(baseUrl, '/api/auth/me', { token: regProvider.data.token });
  assert.equal(provMe.data.user.role, 'provider');
  assert.equal(provMe.data.user.organization_name, 'Dev Tiffins');
  assert.ok(provMe.data.user.provider_profile);

  // Scenario D: NGO profile & verification status
  const ngoMe = await reqJson(baseUrl, '/api/auth/me', { token: regNgo.data.token });
  assert.equal(ngoMe.data.user.role, 'ngo');
  assert.equal(ngoMe.data.user.is_verified, false);
  assert.ok(ngoMe.data.user.ngo_profile);

  // Scenario E: Logout clears session & restores Guest state
  const logoutRes = await reqJson(baseUrl, '/api/auth/logout', { method: 'POST', token: regConsumer.data.token });
  assert.equal(logoutRes.status, 200);
  const afterLogoutMe = await reqJson(baseUrl, '/api/auth/me', { token: regConsumer.data.token });
  assert.equal(afterLogoutMe.data.user, null);
});

test('AI Agents Telemetry, Dynamic Impact Filters, Visualizations, CSV Export & Home Navigation', async (t) => {
  const db = createDatabase(':memory:');
  const server = createAppServer(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    server.close();
    db.close();
  });

  // Verify Home, AI Agents, and Impact navigation & frontend modules
  const html = await (await fetch(`${baseUrl}/`)).text();
  assert.match(html, /data-nav="home"/);
  assert.match(html, /data-nav="agents"/);
  assert.match(html, /data-nav="impact"/);
  assert.match(html, /id="view-agents"/);
  assert.match(html, /id="view-impact"/);

  for (const mod of ['/js/views/agents.js', '/js/views/impact.js', '/js/components/charts.js']) {
    const r = await fetch(`${baseUrl}${mod}`);
    assert.equal(r.status, 200);
  }

  // Trigger real agent activity & impact
  const prov = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Chef Viz', email: 'p_viz@test.com', password: 'password123', role: 'provider', organization_name: 'Viz Kitchen', address: '12 Main Rd, Indiranagar, Bengaluru' }
  });
  assert.equal(prov.status, 201);
  const cons = await reqJson(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { name: 'Consumer Raj', email: 'c_viz@test.com', password: 'password123', role: 'consumer' }
  });
  assert.equal(cons.status, 201);
  const now = Date.now();
  const meal = await reqJson(baseUrl, '/api/listings', {
    method: 'POST',
    token: prov.data.token,
    body: {
      listing_type: 'sell',
      title: 'Millet Meal Box',
      category: 'Vegan',
      quantity_text: '4 kg',
      total_servings: 8,
      price_per_serving: 30,
      prepared_at: now - 10 * 60 * 1000,
      safe_until: now + 120 * 60 * 1000,
      pickup_address: '12 Main Rd, Indiranagar, Bengaluru',
      ingredients: 'Millet, lentils, vegetables'
    }
  });
  assert.equal(meal.status, 201);
  const resv = await reqJson(baseUrl, '/api/reservations', {
    method: 'POST',
    token: cons.data.token,
    body: { listing_id: meal.data.listing.id, quantity: 3, fulfillment_mode: 'Self-pickup' }
  });
  await reqJson(baseUrl, `/api/reservations/${resv.data.reservation.id}/status`, {
    method: 'PATCH',
    token: prov.data.token,
    body: { status: 'Confirmed' }
  });
  await reqJson(baseUrl, `/api/reservations/${resv.data.reservation.id}/status`, {
    method: 'PATCH',
    token: prov.data.token,
    body: { status: 'Collected', verification_code: resv.data.reservation.verification_code }
  });

  // Run Smart Matching & Surplus Prediction agents
  await reqJson(baseUrl, '/api/ai/match', { token: cons.data.token });
  await reqJson(baseUrl, '/api/ai/surplus-prediction', { token: prov.data.token });

  // Check /api/ai/telemetry
  const tel = await reqJson(baseUrl, '/api/ai/telemetry?range=7d&agent=all&page=1&limit=5');
  assert.equal(tel.status, 200);
  assert.equal(tel.data.agents.length, 5);
  assert.ok(tel.data.activity_summary.total_executions >= 1);
  assert.equal(tel.data.visualizations.impact_analytics.verified_meals_rescued, 3);
  assert.equal(tel.data.visualizations.nutrilife.meals_analyzed, 1);

  // Check /api/ai/impact with granularity & range filters
  const imp = await reqJson(baseUrl, '/api/ai/impact?range=7d&granularity=weekly');
  assert.equal(imp.status, 200);
  assert.equal(imp.data.verified_impact.verified_meals_rescued, 3);
  assert.equal(imp.data.category_distribution[0].category, 'Vegan');
  assert.equal(imp.data.provider_contribution[0].label, 'Viz Kitchen');
  assert.equal(imp.data.location_distribution[0].area, 'Indiranagar, Bengaluru');
  assert.ok(imp.data.trend_series.length === 8);
  assert.ok(imp.data.comparison !== null);

  // Check CSV Export
  const csvRes = await fetch(`${baseUrl}/api/ai/impact/export?range=all`);
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get('content-type'), /text\/csv/);
  const csvText = await csvRes.text();
  assert.match(csvText, /Total Verified/);
  assert.match(csvText, /Viz Kitchen/);
  assert.doesNotMatch(csvText, /p_viz@test\.com/);
});
