'use strict';

const { createDatabase, withTransaction } = require('./database');
const { hashPassword } = require('../middleware/auth');
const { generateOtp } = require('../utils/qr');

/**
 * Seeds clearly labeled demonstration accounts, active listings, provider history,
 * and 2 verified collection records so the platform is testable out-of-the-box.
 * Safe and idempotent: skips if demo accounts already exist.
 */
function seedDatabase(db) {
  const existing = db.prepare(`SELECT id FROM users WHERE email = 'provider@bitebridge.demo'`).get();
  if (existing) {
    return { seeded: false, reason: 'Demo data already present.' };
  }

  const now = Date.now();
  const hour = 3600 * 1000;
  const day = 24 * hour;

  withTransaction(db, () => {
    const insUser = db.prepare(`
      INSERT INTO users (
        name, email, phone, password_hash, role, organization_name,
        address, lat, lng, dietary_preferences, is_verified, is_active, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?)
    `);

    const demoPass = hashPassword('DemoUser@2026');
    const adminPass = hashPassword('DemoAdmin@2026');

    const providerId = Number(
      insUser.run(
        'Meera Nair',
        'provider@bitebridge.demo',
        '+91 98450 11223',
        demoPass,
        'provider',
        'GreenBite Hostel Mess & Kitchen',
        '14 Residency Road, Indiranagar, Bengaluru',
        12.9716,
        77.5946,
        '[]',
        now - 14 * day,
        now
      ).lastInsertRowid
    );

    const consumerId = Number(
      insUser.run(
        'Aarav Sharma',
        'consumer@bitebridge.demo',
        '+91 99001 44556',
        demoPass,
        'consumer',
        '',
        '82 100 Feet Road, Indiranagar, Bengaluru',
        12.9762,
        77.6012,
        JSON.stringify(['Veg']),
        now - 10 * day,
        now
      ).lastInsertRowid
    );

    const ngoId = Number(
      insUser.run(
        'Kavita Rao',
        'ngo@bitebridge.demo',
        '+91 98802 77889',
        demoPass,
        'ngo',
        'Annapurna Rescue Foundation',
        '21 MG Road, Bengaluru',
        12.9685,
        77.5920,
        '[]',
        now - 12 * day,
        now
      ).lastInsertRowid
    );

    insUser.run(
      'Platform Administrator',
      'admin@bitebridge.demo',
      '+91 90000 00001',
      adminPass,
      'admin',
      'BiteBridge Operations',
      'BiteBridge HQ',
      12.9716,
      77.5946,
      '[]',
      now - 20 * day,
      now
    );

    db.prepare(`
      INSERT INTO provider_profiles (user_id, provider_type, operating_hours, pickup_instructions, updated_at)
      VALUES (?, 'Hostel Mess & Catering', '08:00 - 22:00', 'Collect from Side Counter B', ?)
    `).run(providerId, now);

    db.prepare(`
      INSERT INTO ngo_profiles (
        user_id, registration_number, service_area, capacity_per_day,
        verification_status, verification_notes, verified_at, updated_at
      ) VALUES (?, 'KA-BLR-NGO-2024-881', 'Central & East Bengaluru', 150, 'Verified', 'Demo verified NGO partner', ?, ?)
    `).run(ngoId, now - 12 * day, now);

    const insListing = db.prepare(`
      INSERT INTO food_listings (
        provider_id, listing_type, title, description, category, dietary_tags,
        ingredients, allergens, nutrition_info, quantity_text, total_servings, available_servings,
        estimated_weight_kg, price_per_serving, prepared_at, safe_until, pickup_address,
        lat, lng, pickup_available, delivery_available, image_url, status, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 1, ?, ?)
    `);

    // 1. High-urgency Veg Thali (expires in 45 min)
    insListing.run(
      providerId,
      'sell',
      'Home-Style Veg Mini Thali',
      'Freshly cooked dal tadka, jeera rice, 2 phulkas, and seasonal sabzi packed cleanly in compostable trays.',
      'Veg',
      JSON.stringify(['Veg']),
      'Wheat flour (atta), yellow lentils (toor dal), basmati rice, seasonal vegetables, cumin, turmeric, sunflower oil',
      JSON.stringify(['Gluten']),
      JSON.stringify({ verified: true, calories_kcal: 540, protein_g: 16, carbs_g: 78, fat_g: 14 }),
      '7 kg',
      20,
      16,
      7.0,
      30,
      now - 90 * 60 * 1000,
      now + 45 * 60 * 1000,
      '14 Residency Road, Indiranagar, Bengaluru',
      12.9716,
      77.5946,
      1,
      1,
      'Available',
      now - 40 * 60 * 1000,
      now
    );

    // 2. Moderate-urgency Vegan Millet Khichdi
    insListing.run(
      providerId,
      'sell',
      'Foxtail Millet Vegetable Khichdi',
      'Warm spiced millet and moong dal khichdi prepared for campus lunch; surplus clean batch available.',
      'Vegan',
      JSON.stringify(['Veg', 'Vegan', 'Dairy-Free', 'Gluten-Free']),
      'Foxtail millet, yellow moong dal, carrots, peas, beans, mustard seeds, curry leaves, cold-pressed groundnut oil',
      JSON.stringify(['Peanuts']),
      JSON.stringify({ verified: true, calories_kcal: 410, protein_g: 14, carbs_g: 62, fat_g: 9 }),
      '4.5 kg',
      12,
      12,
      4.5,
      25,
      now - 60 * 60 * 1000,
      now + 150 * 60 * 1000,
      '14 Residency Road, Indiranagar, Bengaluru',
      12.9716,
      77.5946,
      1,
      0,
      'Available',
      now - 20 * 60 * 1000,
      now
    );

    // 3. Normal listing without nutrition info (demonstrates NutriLife honest missing-data disclosure)
    insListing.run(
      providerId,
      'sell',
      'Evening Bakery Bun & Sandwich Pack',
      'Assorted vegetable grilled sandwiches and whole-wheat buns left from afternoon canteen counter.',
      'Bakery',
      JSON.stringify(['Veg']),
      null,
      null,
      null,
      '3 kg',
      10,
      10,
      3.0,
      20,
      now - 45 * 60 * 1000,
      now + 240 * 60 * 1000,
      '14 Residency Road, Indiranagar, Bengaluru',
      12.9735,
      77.5980,
      1,
      1,
      'Available',
      now - 15 * 60 * 1000,
      now
    );

    // 4. Eligible NGO Donation listing
    const donateListingId = Number(
      insListing.run(
        providerId,
        'donate',
        'Community Event Surplus Pulao & Raita',
        'Clean, untouched catering trays of vegetable pulao and cucumber raita ready for NGO pickup.',
        'Veg',
        JSON.stringify(['Veg']),
        'Basmati rice, mixed vegetables, curd (yogurt), whole spices, ghee',
        JSON.stringify(['Dairy']),
        null,
        '14 kg',
        40,
        40,
        14.0,
        0,
        now - 30 * 60 * 1000,
        now + 160 * 60 * 1000,
        '14 Residency Road, Indiranagar, Bengaluru',
        12.9716,
        77.5946,
        1,
        0,
        'Available',
        now - 10 * 60 * 1000,
        now
      ).lastInsertRowid
    );

    db.prepare(`
      INSERT INTO donations (
        listing_id, provider_id, ngo_id, servings, status, verification_code, is_demo, created_at, updated_at
      ) VALUES (?, ?, NULL, 40, 'Available', ?, 1, ?, ?)
    `).run(donateListingId, providerId, generateOtp(), now - 10 * 60 * 1000, now);

    // 5. Historical completed listing + verified collection (for real verified Impact & Surplus history)
    const pastListingId = Number(
      insListing.run(
        providerId,
        'sell',
        'Yesterday Dinner Rajma Chawal Bowl',
        'Completed surplus batch collected via verified OTP.',
        'Veg',
        JSON.stringify(['Veg']),
        'Red kidney beans, basmati rice, onion, tomato, spices',
        JSON.stringify([]),
        JSON.stringify({ verified: true, calories_kcal: 490, protein_g: 15, carbs_g: 74, fat_g: 10 }),
        '4.2 kg',
        12,
        0,
        4.2,
        30,
        now - 1 * day,
        now - 20 * hour,
        '14 Residency Road, Indiranagar, Bengaluru',
        12.9716,
        77.5946,
        1,
        0,
        'Collected',
        now - 1 * day,
        now - 21 * hour
      ).lastInsertRowid
    );

    const pastResId = Number(
      db.prepare(`
        INSERT INTO reservations (
          listing_id, consumer_id, quantity, fulfillment_mode, delivery_address,
          distance_km, food_total, delivery_fee, total_amount, status,
          verification_code, is_demo, created_at, updated_at
        ) VALUES (?, ?, 3, 'Self-pickup', '', 0.9, 90, 0, 90, 'Collected', '482910', 1, ?, ?)
      `).run(pastListingId, consumerId, now - 23 * hour, now - 21 * hour).lastInsertRowid
    );

    const pastColId = Number(
      db.prepare(`
        INSERT INTO collections (
          transaction_type, reservation_id, donation_id, listing_id,
          provider_id, collector_id, servings_collected, verification_method, verified_at, verified_by
        ) VALUES ('reservation', ?, NULL, ?, ?, ?, 3, 'OTP', ?, ?)
      `).run(pastResId, pastListingId, providerId, consumerId, now - 21 * hour, providerId).lastInsertRowid
    );

    db.prepare(`
      INSERT INTO impact_records (
        collection_id, listing_id, provider_id, collector_id, collector_role,
        meals_rescued, estimated_kg_saved, estimated_co2_kg_avoided, savings_inr, methodology_note, recorded_at
      ) VALUES (?, ?, ?, ?, 'consumer', 3, 1.05, 2.63, 210, ?, ?)
    `).run(
      pastColId,
      pastListingId,
      providerId,
      consumerId,
      'Demo baseline verified OTP collection; 0.35 kg/serving; 2.5 kg CO2e/kg.',
      now - 21 * hour
    );

    // Seed past NGO collection 2 days ago
    const pastDonListingId = Number(
      insListing.run(
        providerId,
        'donate',
        'Community Sambar Rice Batch',
        'Completed NGO rescue batch.',
        'Veg',
        JSON.stringify(['Veg']),
        'Rice, lentils, tamarind, mixed vegetables',
        JSON.stringify([]),
        null,
        '10 kg',
        25,
        0,
        10.0,
        0,
        now - 2 * day,
        now - 44 * hour,
        '14 Residency Road, Indiranagar, Bengaluru',
        12.9716,
        77.5946,
        1,
        0,
        'Collected',
        now - 2 * day,
        now - 45 * hour
      ).lastInsertRowid
    );

    const pastDonId = Number(
      db.prepare(`
        INSERT INTO donations (
          listing_id, provider_id, ngo_id, servings, status, verification_code, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, 25, 'Collected', '771204', 1, ?, ?)
      `).run(pastDonListingId, providerId, ngoId, now - 47 * hour, now - 45 * hour).lastInsertRowid
    );

    const pastDonColId = Number(
      db.prepare(`
        INSERT INTO collections (
          transaction_type, reservation_id, donation_id, listing_id,
          provider_id, collector_id, servings_collected, verification_method, verified_at, verified_by
        ) VALUES ('donation', NULL, ?, ?, ?, ?, 25, 'OTP', ?, ?)
      `).run(pastDonId, pastDonListingId, providerId, ngoId, now - 45 * hour, providerId).lastInsertRowid
    );

    db.prepare(`
      INSERT INTO impact_records (
        collection_id, listing_id, provider_id, collector_id, collector_role,
        meals_rescued, estimated_kg_saved, estimated_co2_kg_avoided, savings_inr, methodology_note, recorded_at
      ) VALUES (?, ?, ?, ?, 'ngo', 25, 10.0, 25.0, 2500, ?, ?)
    `).run(
      pastDonColId,
      pastDonListingId,
      providerId,
      ngoId,
      'Demo baseline verified NGO donation collection; 10 kg parsed weight; 2.5 kg CO2e/kg.',
      now - 45 * hour
    );

    // Seed provider_history for Surplus Prediction Agent across weekdays & windows
    const insHist = db.prepare(`
      INSERT INTO provider_history (
        provider_id, listing_id, day_of_week, meal_window,
        listed_servings, collected_servings, expired_servings, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const todayDow = new Date(now).getDay();
    const historySamples = [
      [todayDow, 'lunch', 18, 16, 2, now - 7 * day],
      [todayDow, 'dinner', 22, 19, 3, now - 7 * day],
      [(todayDow + 6) % 7, 'lunch', 16, 15, 1, now - 1 * day],
      [(todayDow + 6) % 7, 'dinner', 12, 12, 0, now - 1 * day],
      [(todayDow + 5) % 7, 'lunch', 25, 25, 0, now - 2 * day],
      [todayDow, 'breakfast', 14, 12, 2, now - 14 * day]
    ];
    for (const [dow, win, listed, col, exp, ts] of historySamples) {
      insHist.run(providerId, null, dow, win, listed, col, exp, ts);
    }
  });

  return { seeded: true };
}

if (require.main === module) {
  const db = createDatabase();
  const refresh = process.argv.includes('--refresh');
  if (refresh) {
    const now = Date.now();
    // Refresh only seeded demo listings that are still uncollected so demo listings stay browsable
    db.prepare(`
      UPDATE food_listings
      SET prepared_at = ? - 3600000,
          safe_until = CASE
            WHEN title LIKE '%Mini Thali%' THEN ? + 45 * 60000
            WHEN title LIKE '%Khichdi%' THEN ? + 150 * 60000
            WHEN title LIKE '%Bakery%' THEN ? + 240 * 60000
            ELSE ? + 160 * 60000
          END,
          status = CASE
            WHEN available_servings = total_servings THEN 'Available'
            WHEN available_servings > 0 THEN 'Partially Reserved'
            ELSE status
          END,
          updated_at = ?
      WHERE is_demo = 1 AND status NOT IN ('Completed', 'Collected', 'Cancelled')
    `).run(now, now, now, now, now, now);
    db.prepare(`
      UPDATE donations
      SET status = 'Available', updated_at = ?
      WHERE is_demo = 1 AND ngo_id IS NULL AND status = 'Expired'
    `).run(now);
  }
  const res = seedDatabase(db);
  console.log('[BiteBridge Seed]', { ...res, refreshed: refresh });
  db.close();
}

module.exports = { seedDatabase };
