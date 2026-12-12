PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('provider','consumer','ngo','admin')),
  organization_name TEXT,
  address TEXT,
  lat REAL,
  lng REAL,
  dietary_preferences TEXT NOT NULL DEFAULT '[]',
  is_verified INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider_type TEXT NOT NULL DEFAULT 'Restaurant / Mess',
  fssai_or_license TEXT DEFAULT '',
  operating_hours TEXT DEFAULT '',
  pickup_instructions TEXT DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ngo_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  registration_number TEXT DEFAULT '',
  service_area TEXT DEFAULT '',
  capacity_per_day INTEGER DEFAULT 50,
  verification_status TEXT NOT NULL DEFAULT 'Pending' CHECK(verification_status IN ('Pending','Verified','Rejected')),
  verification_notes TEXT DEFAULT '',
  verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verified_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS food_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_type TEXT NOT NULL CHECK(listing_type IN ('sell','donate')),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  category TEXT NOT NULL CHECK(category IN ('Veg','Non-Veg','Vegan','Bakery','Beverage','Other')),
  dietary_tags TEXT NOT NULL DEFAULT '[]',
  ingredients TEXT,
  allergens TEXT,
  nutrition_info TEXT,
  quantity_text TEXT NOT NULL,
  total_servings INTEGER NOT NULL CHECK(total_servings >= 1),
  available_servings INTEGER NOT NULL CHECK(available_servings >= 0),
  estimated_weight_kg REAL,
  price_per_serving REAL NOT NULL DEFAULT 0 CHECK(price_per_serving >= 0),
  prepared_at INTEGER NOT NULL,
  safe_until INTEGER NOT NULL,
  pickup_address TEXT NOT NULL,
  lat REAL,
  lng REAL,
  pickup_available INTEGER NOT NULL DEFAULT 1,
  delivery_available INTEGER NOT NULL DEFAULT 0,
  image_url TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Available' CHECK(status IN ('Available','Partially Reserved','Fully Reserved','Reserved','Confirmed','Ready for Collection','Ready for Pickup','Completed','Collected','Cancelled','Rejected','Expired')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL REFERENCES food_listings(id) ON DELETE CASCADE,
  consumer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK(quantity >= 1),
  fulfillment_mode TEXT NOT NULL CHECK(fulfillment_mode IN ('Self-pickup','Delivery')),
  delivery_address TEXT DEFAULT '',
  distance_km REAL,
  food_total REAL NOT NULL DEFAULT 0,
  delivery_fee REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Reserved','Confirmed','Ready for Collection','Ready for Pickup','Collected','Cancelled','Rejected','Expired')),
  verification_code TEXT NOT NULL,
  notes TEXT DEFAULT '',
  rejection_reason TEXT DEFAULT '',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS donations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL UNIQUE REFERENCES food_listings(id) ON DELETE CASCADE,
  provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ngo_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  servings INTEGER NOT NULL CHECK(servings >= 1),
  status TEXT NOT NULL DEFAULT 'Available' CHECK(status IN ('Available','Pending','Reserved','Confirmed','Ready for Collection','Ready for Pickup','Collected','Cancelled','Rejected','Expired')),
  verification_code TEXT NOT NULL,
  rejection_reason TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_type TEXT NOT NULL CHECK(transaction_type IN ('reservation','donation')),
  reservation_id INTEGER UNIQUE REFERENCES reservations(id) ON DELETE CASCADE,
  donation_id INTEGER UNIQUE REFERENCES donations(id) ON DELETE CASCADE,
  listing_id INTEGER NOT NULL REFERENCES food_listings(id) ON DELETE CASCADE,
  provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  collector_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  servings_collected INTEGER NOT NULL CHECK(servings_collected >= 1),
  verification_method TEXT NOT NULL CHECK(verification_method IN ('OTP','QR')),
  verified_at INTEGER NOT NULL,
  verified_by INTEGER NOT NULL REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS impact_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL UNIQUE REFERENCES collections(id) ON DELETE CASCADE,
  listing_id INTEGER NOT NULL REFERENCES food_listings(id) ON DELETE CASCADE,
  provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  collector_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  collector_role TEXT NOT NULL CHECK(collector_role IN ('consumer','ngo')),
  meals_rescued INTEGER NOT NULL CHECK(meals_rescued >= 1),
  estimated_kg_saved REAL NOT NULL,
  estimated_co2_kg_avoided REAL NOT NULL,
  savings_inr REAL NOT NULL DEFAULT 0,
  methodology_note TEXT NOT NULL,
  recorded_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id INTEGER REFERENCES food_listings(id) ON DELETE SET NULL,
  day_of_week INTEGER NOT NULL CHECK(day_of_week BETWEEN 0 AND 6),
  meal_window TEXT NOT NULL CHECK(meal_window IN ('breakfast','lunch','snacks','dinner')),
  listed_servings INTEGER NOT NULL,
  collected_servings INTEGER NOT NULL DEFAULT 0,
  expired_servings INTEGER NOT NULL DEFAULT 0,
  predicted_servings REAL,
  provider_corrected_servings REAL,
  correction_note TEXT DEFAULT '',
  recorded_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS surplus_predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK(day_of_week BETWEEN 0 AND 6),
  meal_window TEXT NOT NULL CHECK(meal_window IN ('breakfast','lunch','snacks','dinner')),
  predicted_servings REAL NOT NULL,
  confidence_score REAL NOT NULL,
  confidence_label TEXT NOT NULL,
  model_used TEXT NOT NULL,
  sample_count INTEGER NOT NULL,
  provider_adjusted_servings REAL,
  provider_feedback TEXT DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_agent_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_name TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  input_summary TEXT DEFAULT '',
  output_summary TEXT DEFAULT '',
  execution_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  related_listing_id INTEGER REFERENCES food_listings(id) ON DELETE SET NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id INTEGER REFERENCES food_listings(id) ON DELETE SET NULL,
  reservation_id INTEGER REFERENCES reservations(id) ON DELETE SET NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open','In Review','Resolved','Dismissed')),
  admin_notes TEXT DEFAULT '',
  resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  details TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_listings_status_deadline ON food_listings(status, safe_until);
CREATE INDEX IF NOT EXISTS idx_listings_provider ON food_listings(provider_id);
CREATE INDEX IF NOT EXISTS idx_reservations_consumer ON reservations(consumer_id, status);
CREATE INDEX IF NOT EXISTS idx_reservations_listing ON reservations(listing_id, status);
CREATE INDEX IF NOT EXISTS idx_donations_ngo ON donations(ngo_id, status);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at);
CREATE INDEX IF NOT EXISTS idx_impact_recorded ON impact_records(recorded_at);
CREATE INDEX IF NOT EXISTS idx_provider_history_lookup ON provider_history(provider_id, day_of_week, meal_window);
CREATE INDEX IF NOT EXISTS idx_ai_activity_time ON ai_agent_activity(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, expires_at);
