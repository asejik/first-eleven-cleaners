-- =================================================================
-- FIRST ELEVEN CLEANERS — DATABASE SCHEMA (SUPABASE / POSTGRESQL)
-- =================================================================
-- Reference snapshot for building a NEW database from scratch (e.g. a dev
-- project). The live database is changed only through the dated files in
-- supabase/migrations/, which are the source of truth; keep this file in step
-- with them. Verified 2026-10-05 (P03 PR-23): this file, followed by every
-- migration in order, runs cleanly on a fresh Postgres 16 database.
-- =================================================================

-- Enable UUID Extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. ZONES (DFW Service Coverage)
-- NOT USED by the app: zone rules live in ZONE_CONFIG (src/lib/constants.ts).
-- Only /api/health reads this table. Kept for a future admin-editable version.
CREATE TABLE IF NOT EXISTS zones (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(100) NOT NULL,
  minimum_order NUMERIC(10, 2) NOT NULL DEFAULT 45.00,
  service_days TEXT[] NOT NULL DEFAULT '{"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"}',
  express_eligible BOOLEAN NOT NULL DEFAULT true,
  zip_codes TEXT[] NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. CUSTOMERS
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  auth_id UUID UNIQUE, -- linked to Supabase auth.users
  email VARCHAR(255) UNIQUE NOT NULL,
  phone VARCHAR(50),
  full_name VARCHAR(255) NOT NULL,
  role VARCHAR(50) NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'staff', 'admin', 'driver', 'intake_staff', 'rep', 'sales_manager')),
  sms_consent BOOLEAN NOT NULL DEFAULT false,
  sms_promotions_consent BOOLEAN NOT NULL DEFAULT false,
  sms_consent_at TIMESTAMPTZ,
  square_customer_id VARCHAR(255), -- Square customer holding saved cards (SEC-06)
  phone_verified_at TIMESTAMPTZ, -- the owner proved the phone with a texted code (20261008_routine_and_passwordless)
  order_two_nudged_at TIMESTAMPTZ, -- the Day 6 "order two" nudge went out (20261015)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. CUSTOMER PREFERENCES (Eleven's Memory)
CREATE TABLE IF NOT EXISTS customer_preferences (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  starch_level VARCHAR(50) DEFAULT 'none' CHECK (starch_level IN ('none', 'light', 'medium', 'heavy')),
  fold_vs_hang VARCHAR(50) DEFAULT 'hang' CHECK (fold_vs_hang IN ('fold', 'hang')),
  detergent_sensitivity TEXT,
  gate_code VARCHAR(100),
  delivery_instructions TEXT,
  special_notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. ADDRESSES
CREATE TABLE IF NOT EXISTS addresses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  street VARCHAR(255) NOT NULL,
  unit VARCHAR(100),
  city VARCHAR(100) NOT NULL DEFAULT 'Dallas',
  state VARCHAR(20) NOT NULL DEFAULT 'TX',
  zip VARCHAR(20) NOT NULL,
  lat NUMERIC(10, 7),
  lng NUMERIC(10, 7),
  is_default BOOLEAN NOT NULL DEFAULT false,
  delivery_notes TEXT,
  zone_id UUID REFERENCES zones(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_addresses_single_default
  ON addresses (customer_id)
  WHERE is_default = true;

-- 5. ORDERS
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_number VARCHAR(50) UNIQUE NOT NULL,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  address_id UUID REFERENCES addresses(id) ON DELETE RESTRICT,
  status VARCHAR(50) NOT NULL DEFAULT 'booked' CHECK (
    status IN ('booked', 'picked_up', 'weighed_itemized', 'in_cleaning', 'match_ready_check', 'out_for_delivery', 'delivered', 'cancelled')
  ),
  order_type VARCHAR(50) NOT NULL DEFAULT 'mixed' CHECK (
    order_type IN ('dry_clean', 'wash_fold', 'mixed')
  ),
  pickup_date DATE NOT NULL,
  pickup_window VARCHAR(50) NOT NULL CHECK (pickup_window IN ('morning', 'evening')),
  delivery_date DATE,
  delivery_window VARCHAR(50) CHECK (delivery_window IN ('morning', 'evening')),
  weight_lbs NUMERIC(6, 2),
  subtotal NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  express_tier VARCHAR(50) NOT NULL DEFAULT 'standard' CHECK (
    -- express_8hr / express_4hr are retired tiers kept valid for historical rows (SEC-29)
    express_tier IN ('standard', 'express_24hr', 'express_8hr', 'express_4hr')
  ),
  promo_code VARCHAR(50),
  discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  total NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  payment_id VARCHAR(255),
  payment_status VARCHAR(50) NOT NULL DEFAULT 'pending' CHECK (
    payment_status IN ('pending', 'authorized', 'charged', 'failed', 'refunded')
  ),
  notes TEXT,
  express_surcharge NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  express_auto_refunded BOOLEAN NOT NULL DEFAULT false,
  express_refund_amount NUMERIC(10, 2),
  express_refund_reason TEXT,
  square_customer_id VARCHAR(255), -- card on file charged at intake (SEC-06)
  square_card_id VARCHAR(255),
  refunded_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (refunded_amount >= 0), -- synced with Square (PR-05)
  assigned_driver_id UUID REFERENCES customers(id) ON DELETE SET NULL, -- van holding the order (PR-19)
  environmental_fee NUMERIC(10, 2), -- charged on this order (PR-15)
  sales_tax NUMERIC(10, 2),
  idempotency_key UUID, -- one per checkout; a resubmit returns the first order (PR-11)
  -- Card hold for the estimate, captured at intake (20261007_payment_holds.sql)
  hold_payment_id VARCHAR(255),
  hold_amount NUMERIC(10, 2),
  hold_expires_at TIMESTAMPTZ,
  hold_status VARCHAR(20) NOT NULL DEFAULT 'none' CONSTRAINT orders_hold_status_check
    CHECK (hold_status IN ('none', 'scheduled', 'held', 'captured', 'released', 'declined', 'expired')),
  amount_due NUMERIC(10, 2) NOT NULL DEFAULT 0.00, -- still owed after intake (Payment Needed)
  payment_terms_accepted_at TIMESTAMPTZ, -- checkout payment-terms checkbox
  payment_terms_version VARCHAR(40),
  payment_needed_since TIMESTAMPTZ,
  -- 0 none, 1 reminder sent (24 h), 2 staff call due (48 h), 3 owner decision (7 days)
  payment_reminder_stage SMALLINT NOT NULL DEFAULT 0 CONSTRAINT orders_payment_reminder_stage_check
    CHECK (payment_reminder_stage BETWEEN 0 AND 3),
  -- Where the address resolved (20261007_zones_extended_reach.sql)
  zone_id VARCHAR(10),
  distance_miles NUMERIC(6, 1), -- driving miles from the hub, when known
  extended_reach_band VARCHAR(1) CONSTRAINT orders_extended_reach_band_check
    CHECK (extended_reach_band IS NULL OR extended_reach_band IN ('A', 'B')), -- Zone 5 only
  extended_reach_fee NUMERIC(10, 2) NOT NULL DEFAULT 0.00, -- Zone 5 delivery fee, after the Routine discount
  frequency VARCHAR(10) NOT NULL DEFAULT 'one_time' CONSTRAINT orders_frequency_check
    CHECK (frequency IN ('one_time', 'weekly', 'biweekly')), -- recurring plan (Routine)
  routine_membership_id UUID, -- made by a Routine membership (FK added after routine_memberships)
  -- Late-cancel fee: under 2 hours before the window (20261009_late_cancel_fee)
  late_cancel_fee NUMERIC(10, 2),
  late_cancel_status VARCHAR(20) CONSTRAINT orders_late_cancel_status_check
    CHECK (late_cancel_status IS NULL OR late_cancel_status IN ('charged', 'waived', 'declined')),
  late_cancel_at TIMESTAMPTZ,
  -- 'late_cancel' (customer, under 2 hours) or 'no_show' (driver: bag not out) (20261010)
  late_cancel_reason VARCHAR(20) CONSTRAINT orders_late_cancel_reason_check
    CHECK (late_cancel_reason IS NULL OR late_cancel_reason IN ('late_cancel', 'no_show')),
  -- Referral (Give $15 / Get $15) and account credit used on this order (20261010)
  referral_code VARCHAR(20),
  referral_discount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  -- The $15 card (20261218): a new customer's $15 off from a rep code
  intro_discount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  credit_applied NUMERIC(10, 2) NOT NULL DEFAULT 0,
  -- Match-Ready Check (20261014): weighed before it existed (no items 1-5), and the owner's override
  match_ready_intake_exempt BOOLEAN NOT NULL DEFAULT false,
  match_ready_override_reason TEXT,
  match_ready_override_by VARCHAR(255),
  match_ready_override_at TIMESTAMPTZ,
  plant_ticket_number VARCHAR(40), -- the plant's own ticket (20261014)
  plant_piece_count INTEGER CONSTRAINT orders_plant_piece_count_check CHECK (plant_piece_count >= 0), -- (20261202)
  -- A total above the card hold waits for the customer's OK (20261203)
  handover_in_person BOOLEAN NOT NULL DEFAULT false, -- client 2026-12-02: text on arrival
  total_approval VARCHAR(10) CONSTRAINT orders_total_approval_check CHECK (total_approval IN ('awaiting', 'approved', 'declined')),
  total_approval_requested_at TIMESTAMPTZ,
  order_two_discount NUMERIC(10, 2) NOT NULL DEFAULT 0, -- automatic $10 off order two (20261015)
  -- rep_code (FK to reps) is added after reps (20261014)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. ORDER ITEMS
CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  garment_type VARCHAR(100) NOT NULL,
  service_type VARCHAR(50) NOT NULL DEFAULT 'dry_clean' CONSTRAINT order_items_service_type_check
    CHECK (service_type IN ('dry_clean', 'wash_fold', 'alteration')),
  quantity INT NOT NULL DEFAULT 1,
  unit_price NUMERIC(10, 2) NOT NULL,
  subtotal NUMERIC(10, 2) NOT NULL,
  notes TEXT,
  -- Alterations and quotes (20261007_alterations_quotes.sql)
  details JSONB, -- fit instruction and notes for an alteration
  -- none | pending | within_band | awaiting_approval | approved | declined | returned
  quote_status VARCHAR(20) NOT NULL DEFAULT 'none' CONSTRAINT order_items_quote_status_check
    CHECK (quote_status IN ('none', 'pending', 'within_band', 'awaiting_approval', 'approved', 'declined', 'returned')),
  quoted_unit_price NUMERIC(10, 2),
  quote_requested_at TIMESTAMPTZ,
  -- 0 quote sent, 1 reminder sent (24 h), 2 staff call due (48 h)
  quote_reminder_stage SMALLINT NOT NULL DEFAULT 0 CONSTRAINT order_items_quote_reminder_stage_check
    CHECK (quote_reminder_stage BETWEEN 0 AND 2),
  quote_decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_order_items_awaiting_quote ON order_items(quote_requested_at)
  WHERE quote_status = 'awaiting_approval';

-- 6b. ORDER PAYMENTS: one row per Square payment (hold, top-up, charge, quote).
-- Server only: RLS on, no policies, no grants (20261007_payment_holds.sql)
CREATE TABLE IF NOT EXISTS order_payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  square_payment_id VARCHAR(255) UNIQUE,
  kind VARCHAR(20) NOT NULL CONSTRAINT order_payments_kind_check CHECK (kind IN ('hold', 'top_up', 'charge', 'quote', 'late_cancel')),
  amount NUMERIC(10, 2) NOT NULL CHECK (amount >= 0),
  status VARCHAR(20) NOT NULL CHECK (status IN ('approved', 'completed', 'canceled', 'failed')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_payments_order ON order_payments(order_id);
CREATE INDEX IF NOT EXISTS idx_orders_late_cancel ON orders(customer_id, late_cancel_at) WHERE late_cancel_status IS NOT NULL;

-- 7. ORDER EVENTS (Timeline & Notification Audit Trail)
CREATE TABLE IF NOT EXISTS order_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status VARCHAR(50) NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note TEXT,
  triggered_by VARCHAR(100) DEFAULT 'system'
);

-- 8. GARMENT PHOTOS (Garment Passport & Proof)
CREATE TABLE IF NOT EXISTS garment_photos (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_item_id UUID REFERENCES order_items(id) ON DELETE SET NULL,
  photo_type VARCHAR(50) NOT NULL CONSTRAINT garment_photos_photo_type_check CHECK (
    photo_type IN ('intake', 'return', 'delivery_proof', 'pickup_proof', 'customer_reference', 'no_show_proof', 'pocket_item', 'stain')
  ),
  photo_url TEXT NOT NULL,
  condition_notes TEXT,
  captured_by VARCHAR(100),
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. TIME SLOTS
-- NOT USED by the app: capacity is counted from orders (src/app/api/bookings).
CREATE TABLE IF NOT EXISTS time_slots (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  date DATE NOT NULL,
  "window" VARCHAR(50) NOT NULL CHECK ("window" IN ('morning', 'evening')),
  capacity INT NOT NULL DEFAULT 20,
  booked_count INT NOT NULL DEFAULT 0,
  is_available BOOLEAN NOT NULL DEFAULT true,
  zone_id UUID REFERENCES zones(id) ON DELETE CASCADE,
  UNIQUE(date, "window", zone_id)
);

-- 10. PROMO CODES
CREATE TABLE IF NOT EXISTS promo_codes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code VARCHAR(50) UNIQUE NOT NULL,
  discount_type VARCHAR(50) NOT NULL DEFAULT 'percentage' CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(10, 2) NOT NULL,
  max_uses INT,
  current_uses INT NOT NULL DEFAULT 0,
  valid_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true
);

-- 11. COMMERCIAL ACCOUNTS
CREATE TABLE IF NOT EXISTS commercial_accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_name VARCHAR(255) NOT NULL,
  contact_name VARCHAR(255) NOT NULL,
  contact_email VARCHAR(255) NOT NULL,
  contact_phone VARCHAR(50) NOT NULL,
  billing_email VARCHAR(255),
  rate_card_id VARCHAR(100),
  payment_terms VARCHAR(50) DEFAULT 'net_30',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. STAFF
-- NOT USED for access control: roles come from customers.role (SEC-02).
CREATE TABLE IF NOT EXISTS staff (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  role VARCHAR(50) NOT NULL CHECK (role IN ('admin', 'driver', 'intake_staff')),
  email VARCHAR(255) UNIQUE NOT NULL,
  phone VARCHAR(50),
  is_active BOOLEAN NOT NULL DEFAULT true
);

-- 14. CLAIMS (Make It Right)
CREATE TABLE IF NOT EXISTS claims (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  issue_type VARCHAR(50) NOT NULL CHECK (
    issue_type IN ('damage', 'lost_item', 'quality', 'wrong_item', 'other')
  ),
  description TEXT NOT NULL,
  photo_urls TEXT[] DEFAULT '{}',
  status VARCHAR(50) NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'investigating', 'resolved', 'refunded')
  ),
  resolution_notes TEXT,
  refund_amount NUMERIC(10, 2), -- PR-05
  square_refund_id VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. ERROR LOGS
CREATE TABLE IF NOT EXISTS error_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  error_type VARCHAR(100) NOT NULL,
  message TEXT NOT NULL,
  user_id VARCHAR(100),
  route VARCHAR(255),
  stack_trace TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =================================================================
-- INDEXES FOR HIGH PERFORMANCE
-- =================================================================
CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_pickup_date ON orders(pickup_date);
CREATE INDEX IF NOT EXISTS idx_order_events_order_id ON order_events(order_id);
CREATE INDEX IF NOT EXISTS idx_garment_photos_order_id ON garment_photos(order_id);
CREATE INDEX IF NOT EXISTS idx_time_slots_lookup ON time_slots(date, "window", is_available);

-- =================================================================
-- AUTOMATIC TIMESTAMP UPDATER FUNCTION
-- =================================================================
CREATE OR REPLACE FUNCTION update_timestamp_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
ALTER FUNCTION update_timestamp_column() SET search_path = public, pg_temp; -- SEC-17

CREATE TRIGGER update_customers_modtime
BEFORE UPDATE ON customers
FOR EACH ROW EXECUTE FUNCTION update_timestamp_column();

CREATE TRIGGER update_orders_modtime
BEFORE UPDATE ON orders
FOR EACH ROW EXECUTE FUNCTION update_timestamp_column();

-- =================================================================
-- AUTH TRIGGERS: customer rows and verified-email account linking (SEC-03)
-- =================================================================
-- Signup: create the customer row; link an existing guest row only if confirmed
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  new_cust_id UUID;
BEGIN
  INSERT INTO public.customers (auth_id, email, full_name, phone)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'phone', '')
  )
  ON CONFLICT (email) DO UPDATE
    SET auth_id = EXCLUDED.auth_id
    WHERE public.customers.auth_id IS NULL
      AND NEW.email_confirmed_at IS NOT NULL
  RETURNING id INTO new_cust_id;

  -- Create default customer preferences entry
  IF new_cust_id IS NOT NULL THEN
    INSERT INTO public.customer_preferences (customer_id)
    VALUES (new_cust_id)
    ON CONFLICT (customer_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$function$;

-- Email confirmed: link the oldest unlinked guest record with that email
CREATE OR REPLACE FUNCTION public.link_customer_on_email_confirm()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  linked_id UUID;
BEGIN
  -- Already linked at signup (no guest record existed): nothing to do
  IF EXISTS (SELECT 1 FROM public.customers WHERE auth_id = NEW.id) THEN
    RETURN NEW;
  END IF;

  UPDATE public.customers
  SET auth_id = NEW.id,
      updated_at = NOW()
  WHERE id = (
    SELECT id FROM public.customers
    WHERE lower(email) = lower(NEW.email) AND auth_id IS NULL
    ORDER BY created_at
    LIMIT 1
  )
  RETURNING id INTO linked_id;

  IF linked_id IS NOT NULL THEN
    INSERT INTO public.customer_preferences (customer_id)
    VALUES (linked_id)
    ON CONFLICT (customer_id) DO NOTHING;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never block email confirmation because of a linking problem
  RAISE WARNING 'link_customer_on_email_confirm failed for %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_auth_user_email_confirmed ON auth.users;
CREATE TRIGGER on_auth_user_email_confirmed
  AFTER UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW
  WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.link_customer_on_email_confirm();

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Text-code sign-in only goes to a phone its owner proved: a new phone is unproven
CREATE OR REPLACE FUNCTION public.clear_phone_verification()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $function$
BEGIN
  -- A new phone is unproven, unless this same update is the verification
  IF NEW.phone IS DISTINCT FROM OLD.phone AND NEW.phone_verified_at IS NOT DISTINCT FROM OLD.phone_verified_at THEN
    NEW.phone_verified_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS customers_clear_phone_verification ON customers;
CREATE TRIGGER customers_clear_phone_verification
  BEFORE UPDATE OF phone ON customers
  FOR EACH ROW EXECUTE FUNCTION public.clear_phone_verification();

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.link_customer_on_email_confirm() FROM PUBLIC, anon, authenticated;

-- =================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- =================================================================
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE garment_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE claims ENABLE ROW LEVEL SECURITY;

-- Customers can view their own record and edit only name/phone (SEC-04)
CREATE POLICY customers_select_self ON customers
  FOR SELECT USING (auth.uid() = auth_id);
CREATE POLICY customers_update_self ON customers
  FOR UPDATE USING (auth.uid() = auth_id) WITH CHECK (auth.uid() = auth_id);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON customers FROM anon, authenticated;
GRANT UPDATE (full_name, phone) ON customers TO authenticated;
GRANT UPDATE (sms_consent, sms_promotions_consent, sms_consent_at) ON customers TO authenticated;

-- Customer Preferences
CREATE POLICY customer_prefs_self ON customer_preferences
  FOR ALL USING (
    customer_id IN (SELECT id FROM customers WHERE auth_id = auth.uid())
  );

-- Addresses
CREATE POLICY addresses_self ON addresses
  FOR ALL USING (
    customer_id IN (SELECT id FROM customers WHERE auth_id = auth.uid())
  );

-- Orders
CREATE POLICY orders_customer_view ON orders
  FOR SELECT USING (
    customer_id IN (SELECT id FROM customers WHERE auth_id = auth.uid())
  );

CREATE POLICY orders_customer_insert ON orders
  FOR INSERT WITH CHECK (
    customer_id IN (SELECT id FROM customers WHERE auth_id = auth.uid())
  );

-- Order Items
CREATE POLICY order_items_customer_view ON order_items
  FOR SELECT USING (
    order_id IN (
      SELECT id FROM orders WHERE customer_id IN (
        SELECT id FROM customers WHERE auth_id = auth.uid()
      )
    )
  );

-- Garment Photos
CREATE POLICY garment_photos_customer_view ON garment_photos
  FOR SELECT USING (
    order_id IN (
      SELECT id FROM orders WHERE customer_id IN (
        SELECT id FROM customers WHERE auth_id = auth.uid()
      )
    )
  );

-- Claims
CREATE POLICY claims_self ON claims
  FOR ALL USING (
    customer_id IN (SELECT id FROM customers WHERE auth_id = auth.uid())
  );

-- =================================================================
-- SERVER FUNCTIONS
-- =================================================================
-- Atomic promo-code reservation used by /api/bookings (SEC-15)
CREATE OR REPLACE FUNCTION public.reserve_promo_use(p_code TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $function$
  WITH reserved AS (
    UPDATE promo_codes
    SET current_uses = current_uses + 1
    WHERE code = p_code
      AND is_active = true
      AND (max_uses IS NULL OR current_uses < max_uses)
      AND (valid_from IS NULL OR valid_from <= NOW())
      AND (valid_until IS NULL OR valid_until >= NOW())
    RETURNING id
  )
  SELECT EXISTS (SELECT 1 FROM reserved);
$function$;

REVOKE EXECUTE ON FUNCTION public.reserve_promo_use(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_promo_use(TEXT) TO service_role;


-- =================================================================
-- OBJECTS ADDED BY MIGRATIONS (kept here so a new database matches live)
-- =================================================================
-- From 20260922_production_readiness_hardening.sql
ALTER TABLE zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE commercial_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE error_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_slots ENABLE ROW LEVEL SECURITY;

CREATE POLICY zones_public_read ON zones FOR SELECT USING (is_active = true);
CREATE POLICY promo_codes_public_read ON promo_codes FOR SELECT USING (is_active = true);
CREATE POLICY staff_admin_read ON staff
  FOR SELECT USING (EXISTS (SELECT 1 FROM customers WHERE customers.auth_id = auth.uid() AND customers.role = 'admin'));
CREATE POLICY commercial_accounts_staff_access ON commercial_accounts
  FOR ALL USING (EXISTS (SELECT 1 FROM customers WHERE customers.auth_id = auth.uid() AND customers.role IN ('admin', 'staff')));
CREATE POLICY error_logs_admin_read ON error_logs
  FOR SELECT USING (EXISTS (SELECT 1 FROM customers WHERE customers.auth_id = auth.uid() AND customers.role = 'admin'));

CREATE INDEX IF NOT EXISTS idx_addresses_customer_id ON addresses(customer_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_claims_order_id ON claims(order_id);
CREATE INDEX IF NOT EXISTS idx_claims_customer_id ON claims(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_pickup_composite ON orders(pickup_date, pickup_window, status);
CREATE INDEX IF NOT EXISTS idx_orders_express_lookup ON orders(pickup_date, express_tier, status);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  admin_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  admin_email VARCHAR(255) NOT NULL,
  action VARCHAR(100) NOT NULL,
  target_type VARCHAR(50) NOT NULL,
  target_id VARCHAR(100) NOT NULL,
  details JSONB DEFAULT '{}'::jsonb,
  ip_address VARCHAR(50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target ON admin_audit_logs(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at ON admin_audit_logs(created_at DESC);
ALTER TABLE admin_audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_audit_logs_admin_view ON admin_audit_logs
  FOR SELECT USING (EXISTS (SELECT 1 FROM customers WHERE customers.auth_id = auth.uid() AND customers.role = 'admin'));

-- Photo buckets: private, 10 MB images only
-- (20261004_lock_storage_uploads.sql, 20261005_private_photo_buckets.sql)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'storage') THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES
      ('garment-photos', 'garment-photos', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
      ('claims-photos', 'claims-photos', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic'])
    ON CONFLICT (id) DO UPDATE
      SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
END $$;

-- Browser roles keep only what they use (20261005_tighten_table_grants.sql)
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE INSERT, UPDATE, DELETE ON TABLES FROM anon;
GRANT UPDATE (full_name, phone, sms_consent, sms_promotions_consent, sms_consent_at) ON customers TO authenticated;

-- Customer phones are stored in E.164 (20261005_normalize_customer_phones.sql, PR-18)
CREATE OR REPLACE FUNCTION public.normalize_phone_e164(raw TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $function$
DECLARE
  digits TEXT := regexp_replace(coalesce(raw, ''), '\D', '', 'g');
BEGIN
  IF btrim(coalesce(raw, '')) LIKE '+%' THEN
    IF digits LIKE '1%' THEN
      RETURN CASE WHEN length(digits) = 11 THEN '+' || digits END;
    END IF;
    RETURN CASE WHEN length(digits) BETWEEN 8 AND 15 THEN '+' || digits END;
  END IF;
  IF length(digits) = 10 THEN RETURN '+1' || digits; END IF;
  IF length(digits) = 11 AND digits LIKE '1%' THEN RETURN '+' || digits; END IF;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.customers_normalize_phone()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
BEGIN
  NEW.phone := coalesce(public.normalize_phone_e164(NEW.phone), NEW.phone);
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS customers_normalize_phone ON customers;
CREATE TRIGGER customers_normalize_phone
  BEFORE INSERT OR UPDATE OF phone ON customers
  FOR EACH ROW EXECUTE FUNCTION public.customers_normalize_phone();

REVOKE EXECUTE ON FUNCTION public.customers_normalize_phone() FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_orders_assigned_driver ON orders(assigned_driver_id) WHERE assigned_driver_id IS NOT NULL;

-- admin_audit_logs is append-only (20261005_admin_audit_immutable.sql, PR-24)
CREATE OR REPLACE FUNCTION public.admin_audit_logs_block_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_audit_logs_block_changes() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS admin_audit_logs_no_update_delete ON admin_audit_logs;
CREATE TRIGGER admin_audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON admin_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.admin_audit_logs_block_changes();

DROP TRIGGER IF EXISTS admin_audit_logs_no_truncate ON admin_audit_logs;
CREATE TRIGGER admin_audit_logs_no_truncate
  BEFORE TRUNCATE ON admin_audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION public.admin_audit_logs_block_changes();


-- Dashboard aggregates (20261005_dashboard_summaries.sql, PR-14)
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);

CREATE OR REPLACE FUNCTION public.mission_control_summary(p_today DATE)
RETURNS JSON
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $function$
  SELECT json_build_object(
    'active_count', (SELECT count(*) FROM orders WHERE status NOT IN ('delivered', 'cancelled')),
    'total_count', (SELECT count(*) FROM orders),
    'today_sales', (
      SELECT coalesce(sum(total), 0) FROM orders
      WHERE status <> 'cancelled'
        AND ((created_at AT TIME ZONE 'America/Chicago')::date = p_today OR pickup_date = p_today)
    ),
    'active_lbs', (SELECT coalesce(sum(weight_lbs), 0) FROM orders WHERE status NOT IN ('delivered', 'cancelled')),
    'active_pieces', (
      SELECT coalesce(sum(oi.quantity), 0)
      FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.status NOT IN ('delivered', 'cancelled') AND oi.service_type = 'dry_clean'
    ),
    'net_revenue', (
      SELECT coalesce(sum(total - refunded_amount), 0) FROM orders WHERE payment_status IN ('charged', 'refunded')
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.order_financial_summary(p_from DATE, p_to DATE)
RETURNS JSON
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $function$
  WITH o AS (
    SELECT *, payment_status IN ('charged', 'refunded') AS collected
    FROM orders
    WHERE (created_at AT TIME ZONE 'America/Chicago')::date BETWEEN p_from AND p_to
  )
  SELECT json_build_object(
    'gross_revenue', coalesce(sum(total) FILTER (WHERE collected), 0),
    'refunded_total', coalesce(sum(refunded_amount) FILTER (WHERE collected), 0),
    'net_revenue', coalesce(sum(total - refunded_amount) FILTER (WHERE collected), 0),
    'sales_tax_collected', coalesce(sum(sales_tax) FILTER (WHERE collected), 0),
    'environmental_fees_collected', coalesce(sum(environmental_fee) FILTER (WHERE collected), 0),
    'in_vault', coalesce(sum(total) FILTER (WHERE payment_status IN ('authorized', 'pending') AND status <> 'cancelled'), 0),
    'charged_count', count(*) FILTER (WHERE payment_status = 'charged'),
    'authorized_count', count(*) FILTER (WHERE payment_status IN ('authorized', 'pending') AND status <> 'cancelled'),
    'failed_count', count(*) FILTER (WHERE payment_status = 'failed'),
    'refunded_count', count(*) FILTER (WHERE payment_status = 'refunded'),
    'total_transactions', count(*),
    'aov', CASE WHEN count(*) FILTER (WHERE collected) > 0
                THEN round(sum(total) FILTER (WHERE collected) / count(*) FILTER (WHERE collected), 2)
                ELSE 0 END
  )
  FROM o;
$function$;

REVOKE EXECUTE ON FUNCTION public.mission_control_summary(DATE) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.order_financial_summary(DATE, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mission_control_summary(DATE) TO service_role;
GRANT EXECUTE ON FUNCTION public.order_financial_summary(DATE, DATE) TO service_role;

-- Bookings are created in one transaction; a repeated checkout returns the first order
-- (20261005_atomic_booking.sql, PR-10 / PR-11; saves the card hold since 20261007_payment_holds.sql)
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency_key ON orders(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Card holds and Payment Needed lists for the daily job and Mission Control (20261007_payment_holds.sql)
CREATE INDEX IF NOT EXISTS idx_orders_hold_expires ON orders(hold_expires_at) WHERE hold_status = 'held';
CREATE INDEX IF NOT EXISTS idx_orders_hold_scheduled ON orders(pickup_date) WHERE hold_status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_orders_payment_needed ON orders(payment_needed_since) WHERE payment_status = 'failed';
REVOKE ALL ON order_payments FROM anon, authenticated;
GRANT ALL ON order_payments TO service_role;

-- ZONES AND EXTENDED REACH (20261007_zones_extended_reach.sql). Server only: RLS on, no
-- policies, no grants to anon/authenticated.
-- Coverage settings edited in Mission Control (key 'coverage'; defaults in constants.ts)
CREATE TABLE IF NOT EXISTS app_settings (
  key VARCHAR(60) PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by VARCHAR(255)
);
ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_settings FROM anon, authenticated;
GRANT ALL ON app_settings TO service_role;

-- Driving miles from the hub per normalized address (one routing lookup per address)
CREATE TABLE IF NOT EXISTS distance_cache (
  address_key VARCHAR(400) PRIMARY KEY,
  miles NUMERIC(6, 1) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE distance_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON distance_cache FROM anon, authenticated;
GRANT ALL ON distance_cache TO service_role;

-- "Not in your area yet": addresses beyond the last Extended Reach band
CREATE TABLE IF NOT EXISTS waitlist (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  full_name VARCHAR(255),
  email VARCHAR(255),
  phone VARCHAR(30),
  street VARCHAR(255),
  city VARCHAR(100),
  zip VARCHAR(10) NOT NULL,
  miles NUMERIC(6, 1),
  source VARCHAR(30) NOT NULL DEFAULT 'booking',
  -- 'beyond' the last band / outside North Texas, or Zone 5 before its first run (20261007_zones_v2)
  reason VARCHAR(30) NOT NULL DEFAULT 'beyond' CONSTRAINT waitlist_reason_check CHECK (reason IN ('beyond', 'zone5_not_started')),
  -- Ticked "text me" when joining; when they were told Zone 5 opened (20261008_zone5_messages)
  sms_consent BOOLEAN NOT NULL DEFAULT false,
  notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT waitlist_contact_check CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_waitlist_created ON waitlist(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_waitlist_zone5_pending
  ON waitlist(created_at) WHERE reason = 'zone5_not_started' AND notified_at IS NULL;
ALTER TABLE waitlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON waitlist FROM anon, authenticated;
GRANT ALL ON waitlist TO service_role;

-- Passwordless sign-in codes (hashed, 10 minutes, 5 tries), server only (20261008_routine_and_passwordless)
CREATE TABLE IF NOT EXISTS sign_in_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('sign_in', 'verify_phone')),
  code_hash VARCHAR(64) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sign_in_codes_customer ON sign_in_codes(customer_id, created_at DESC);
ALTER TABLE sign_in_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sign_in_codes FROM anon, authenticated;
GRANT ALL ON sign_in_codes TO service_role;

-- Routine memberships: the standing subscription (client 2026-10-08)
CREATE TABLE IF NOT EXISTS routine_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  cadence VARCHAR(10) NOT NULL CHECK (cadence IN ('weekly', 'biweekly')),
  pickup_day VARCHAR(10) NOT NULL CHECK (pickup_day IN ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday')),
  pickup_window VARCHAR(20) NOT NULL,
  address_id UUID REFERENCES addresses(id) ON DELETE SET NULL,
  next_pickup_date DATE,
  paused_until DATE,
  consecutive_skips INT NOT NULL DEFAULT 0,
  -- What each automatic pickup is estimated at (the services booked when joining)
  template JSONB NOT NULL DEFAULT '{}'::jsonb,
  square_customer_id VARCHAR(255),
  square_card_id VARCHAR(255),
  terms_version VARCHAR(20) NOT NULL,
  terms_accepted_at TIMESTAMPTZ NOT NULL,
  enrolled_order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  -- The branded bag, given on the first pickup (20261009_routine_bag)
  bag_delivered_at TIMESTAMPTZ,
  bag_delivered_by VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_routine_one_open_per_customer
  ON routine_memberships(customer_id) WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_routine_next_pickup ON routine_memberships(next_pickup_date) WHERE status = 'active';
ALTER TABLE routine_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON routine_memberships FROM anon, authenticated;
GRANT SELECT ON routine_memberships TO authenticated;
GRANT ALL ON routine_memberships TO service_role;
DROP POLICY IF EXISTS routine_memberships_customer_read ON routine_memberships;
CREATE POLICY routine_memberships_customer_read ON routine_memberships
  FOR SELECT USING (customer_id IN (SELECT id FROM customers WHERE auth_id = auth.uid()));

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_routine_membership_id_fkey;
ALTER TABLE orders ADD CONSTRAINT orders_routine_membership_id_fkey
  FOREIGN KEY (routine_membership_id) REFERENCES routine_memberships(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_orders_routine ON orders(routine_membership_id, pickup_date) WHERE routine_membership_id IS NOT NULL;

-- Referrals, account credit, territories, Founding 111 and tier-down history (20261010_referrals_founding_tiers)
CREATE TABLE IF NOT EXISTS referral_codes (
  customer_id UUID PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  code VARCHAR(20) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE referral_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON referral_codes FROM anon, authenticated;
GRANT ALL ON referral_codes TO service_role;

CREATE TABLE IF NOT EXISTS referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  referred_customer_id UUID NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
  referred_order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  code VARCHAR(20) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'rewarded', 'void')),
  -- A friend's own code, or "Who gave you this card?" (20261218)
  source VARCHAR(10) NOT NULL DEFAULT 'code' CONSTRAINT referrals_source_check CHECK (source IN ('code', 'card')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rewarded_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_customer_id);
ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON referrals FROM anon, authenticated;
GRANT ALL ON referrals TO service_role;

CREATE TABLE IF NOT EXISTS customer_credits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount <> 0),
  reason VARCHAR(30) NOT NULL CONSTRAINT customer_credits_reason_check
    CHECK (reason IN ('referral_reward', 'make_it_right', 'used', 'adjustment', 'referral_reversed')),
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  referral_id UUID REFERENCES referrals(id) ON DELETE SET NULL,
  note TEXT,
  created_by VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_customer_credits_customer ON customer_credits(customer_id, created_at DESC);
-- A reward is granted once per referral, and credit is used once per order
CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_credits_one_reward ON customer_credits(referral_id) WHERE reason = 'referral_reward';
CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_credits_one_use ON customer_credits(order_id) WHERE reason = 'used';
CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_credits_one_reversal ON customer_credits(referral_id) WHERE reason = 'referral_reversed';
ALTER TABLE customer_credits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON customer_credits FROM anon, authenticated;
GRANT ALL ON customer_credits TO service_role;


-- 3. Territories and Founding 111
CREATE TABLE IF NOT EXISTS territories (
  id VARCHAR(10) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  zone_id VARCHAR(10) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS territory_zips (
  zip VARCHAR(5) PRIMARY KEY,
  territory_id VARCHAR(10) NOT NULL REFERENCES territories(id) ON UPDATE CASCADE ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_territory_zips_territory ON territory_zips(territory_id);
ALTER TABLE territories ENABLE ROW LEVEL SECURITY;
ALTER TABLE territory_zips ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON territories, territory_zips FROM anon, authenticated;
GRANT ALL ON territories, territory_zips TO service_role;

CREATE TABLE IF NOT EXISTS founding_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  territory_id VARCHAR(10) NOT NULL REFERENCES territories(id) ON UPDATE CASCADE,
  number INT NOT NULL CHECK (number BETWEEN 1 AND 111),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  membership_id UUID REFERENCES routine_memberships(id) ON DELETE SET NULL,
  -- Lifetime pricing: the plan discount rates on the day they joined
  locked_weekly_percent INT NOT NULL,
  locked_biweekly_percent INT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Set when the membership is cancelled; they have 60 days to come back
  ended_at TIMESTAMPTZ,
  UNIQUE (territory_id, number)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_founding_one_per_customer ON founding_members(customer_id);
ALTER TABLE founding_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON founding_members FROM anon, authenticated;
GRANT ALL ON founding_members TO service_role;

-- The next founder number in a territory (1-111), one at a time. A founder keeps their
-- number (and locked rates) while their membership is open or paused, and gets it back if
-- they rejoin within 60 days of cancelling; after that, founder status is gone for good.
-- Returns the number, or NULL (no founder status: the 111 are taken, or it lapsed).
CREATE OR REPLACE FUNCTION public.claim_founding_number(
  p_territory VARCHAR, p_customer UUID, p_membership UUID, p_weekly INT, p_biweekly INT
)
RETURNS INT
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_number INT;
  v_ended TIMESTAMPTZ;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('f11_founding_' || p_territory));
  SELECT number, ended_at INTO v_number, v_ended FROM founding_members WHERE customer_id = p_customer;
  IF FOUND THEN
    IF v_ended IS NULL OR v_ended > NOW() - INTERVAL '60 days' THEN
      UPDATE founding_members SET ended_at = NULL, membership_id = p_membership WHERE customer_id = p_customer;
      RETURN v_number;
    END IF;
    RETURN NULL;
  END IF;
  SELECT count(*) + 1 INTO v_number FROM founding_members WHERE territory_id = p_territory;
  IF v_number > 111 THEN
    RETURN NULL;
  END IF;
  INSERT INTO founding_members (territory_id, number, customer_id, membership_id, locked_weekly_percent, locked_biweekly_percent)
  VALUES (p_territory, v_number, p_customer, p_membership, p_weekly, p_biweekly);
  RETURN v_number;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.claim_founding_number(VARCHAR, UUID, UUID, INT, INT) FROM PUBLIC, anon, authenticated;

-- The client's starting list (Mission Control edits it from here)
INSERT INTO territories (id, name, zone_id) VALUES
  ('1A', 'Home Turf — Farmers Branch · Addison · Carrollton', 'zone_1'),
  ('1B', 'North Dallas — Prestonwood · Far North Dallas', 'zone_1'),
  ('1C', 'Park Cities & Preston Hollow', 'zone_1'),
  ('1D', 'Plano', 'zone_1'),
  ('1E', 'Frisco', 'zone_1'),
  ('1F', 'Richardson', 'zone_1'),
  ('1G', 'Lewisville · The Colony', 'zone_1'),
  ('1H', 'Flower Mound · Coppell', 'zone_1'),
  ('2', 'Dallas Central & Mid-Cities', 'zone_2'),
  ('3', 'Outer Ring', 'zone_3'),
  ('4', 'Far Metroplex', 'zone_4'),
  ('5A', 'Burleson', 'zone_5'),
  ('5B', 'Waxahachie', 'zone_5'),
  ('5C', 'Greenville', 'zone_5'),
  ('5D', 'Sherman', 'zone_5'),
  ('5E', 'Denison', 'zone_5'),
  ('5F', 'Weatherford', 'zone_5'),
  ('5G', 'Corsicana', 'zone_5'),
  ('5H', 'Gainesville', 'zone_5')
ON CONFLICT (id) DO NOTHING;

INSERT INTO territory_zips (zip, territory_id) VALUES
  ('75001', '1A'),
  ('75006', '1A'),
  ('75007', '1A'),
  ('75010', '1A'),
  ('75234', '1A'),
  ('75244', '1A'),
  ('75287', '1A'),
  ('75230', '1B'),
  ('75240', '1B'),
  ('75248', '1B'),
  ('75251', '1B'),
  ('75252', '1B'),
  ('75254', '1B'),
  ('75205', '1C'),
  ('75220', '1C'),
  ('75225', '1C'),
  ('75229', '1C'),
  ('75209', '1C'),
  ('75023', '1D'),
  ('75024', '1D'),
  ('75025', '1D'),
  ('75074', '1D'),
  ('75075', '1D'),
  ('75093', '1D'),
  ('75094', '1D'),
  ('75033', '1E'),
  ('75034', '1E'),
  ('75035', '1E'),
  ('75036', '1E'),
  ('75080', '1F'),
  ('75081', '1F'),
  ('75082', '1F'),
  ('75243', '1F'),
  ('75056', '1G'),
  ('75057', '1G'),
  ('75067', '1G'),
  ('75077', '1G'),
  ('75019', '1H'),
  ('75022', '1H'),
  ('75028', '1H'),
  ('75002', '2'),
  ('75013', '2'),
  ('75038', '2'),
  ('75039', '2'),
  ('75060', '2'),
  ('75061', '2'),
  ('75062', '2'),
  ('75063', '2'),
  ('75235', '2'),
  ('75069', '2'),
  ('75070', '2'),
  ('75071', '2'),
  ('75072', '2'),
  ('75078', '2'),
  ('75201', '2'),
  ('75202', '2'),
  ('75204', '2'),
  ('75206', '2'),
  ('75207', '2'),
  ('75208', '2'),
  ('75214', '2'),
  ('75218', '2'),
  ('75219', '2'),
  ('75223', '2'),
  ('75226', '2'),
  ('75270', '2'),
  ('76034', '2'),
  ('76039', '2'),
  ('76040', '2'),
  ('76051', '2'),
  ('76092', '2'),
  ('75032', '3'),
  ('75050', '3'),
  ('75051', '3'),
  ('75052', '3'),
  ('75054', '3'),
  ('75087', '3'),
  ('75126', '3'),
  ('76006', '3'),
  ('76010', '3'),
  ('76011', '3'),
  ('76012', '3'),
  ('76013', '3'),
  ('76014', '3'),
  ('76015', '3'),
  ('76016', '3'),
  ('76017', '3'),
  ('76018', '3'),
  ('76021', '3'),
  ('76022', '3'),
  ('76053', '3'),
  ('76054', '3'),
  ('76201', '3'),
  ('76202', '3'),
  ('76203', '3'),
  ('76204', '3'),
  ('76205', '3'),
  ('76207', '3'),
  ('76208', '3'),
  ('76209', '3'),
  ('76210', '3'),
  ('76244', '3'),
  ('76248', '3'),
  ('76262', '3'),
  ('76063', '4'),
  ('76102', '4'),
  ('76104', '4'),
  ('76107', '4'),
  ('76109', '4'),
  ('76110', '4'),
  ('76116', '4'),
  ('76028', '5A'),
  ('75165', '5B'),
  ('75167', '5B'),
  ('75401', '5C'),
  ('75402', '5C'),
  ('75090', '5D'),
  ('75092', '5D'),
  ('75020', '5E'),
  ('75021', '5E'),
  ('76086', '5F'),
  ('76087', '5F'),
  ('76088', '5F'),
  ('75109', '5G'),
  ('75110', '5G'),
  ('76240', '5H')
ON CONFLICT (zip) DO NOTHING;

-- 4. Tier-down history
CREATE TABLE IF NOT EXISTS zip_tier_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  zip VARCHAR(5) NOT NULL,
  action VARCHAR(20) NOT NULL CHECK (action IN ('tier_down', 'promote_zone_4')),
  from_minimum NUMERIC(10, 2),
  to_minimum NUMERIC(10, 2),
  orders_counted INT,
  approved_by VARCHAR(255),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_zip_tier_steps_zip ON zip_tier_steps(zip, approved_at DESC);
ALTER TABLE zip_tier_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON zip_tier_steps FROM anon, authenticated;
GRANT ALL ON zip_tier_steps TO service_role;

-- ============================================================================
-- Growth Engine batch 1 (20261014_match_ready_reps)
-- ============================================================================
-- Match-Ready Check: one row per ticked item (1-5 at intake, 6-10 back from the plant, 11 at the door)
CREATE TABLE IF NOT EXISTS match_ready_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item SMALLINT NOT NULL CHECK (item BETWEEN 1 AND 11),
  note TEXT,
  done_by VARCHAR(255),
  done_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, item)
);
ALTER TABLE match_ready_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON match_ready_checks FROM anon, authenticated;
GRANT ALL ON match_ready_checks TO service_role;

-- Rep codes: TERRITORY-WAVE-REP (e.g. 1D-W1-JM); switched off with active = false
CREATE TABLE IF NOT EXISTS reps (
  code VARCHAR(20) PRIMARY KEY CHECK (code ~ '^[0-9A-Z]{1,4}-W[0-9]{1,3}-[A-Z]{2,4}$'),
  territory_id VARCHAR(10) NOT NULL REFERENCES territories(id) ON UPDATE CASCADE,
  rep_name VARCHAR(120) NOT NULL,
  -- 'field' rep or 'driver' (referral cards), paid at different rates (20261017_rep_payouts)
  kind VARCHAR(10) NOT NULL DEFAULT 'field' CONSTRAINT reps_kind_check CHECK (kind IN ('field', 'driver')),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deactivated_at TIMESTAMPTZ
);
-- Which login sees this code's sign-ups and payout (20261201_staff_rep_logins)
ALTER TABLE reps ADD COLUMN IF NOT EXISTS login_customer_id UUID REFERENCES customers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_reps_login ON reps(login_customer_id) WHERE login_customer_id IS NOT NULL;
-- When the login was linked (20261220): a person's codes share chargebacks from that week on
ALTER TABLE reps ADD COLUMN IF NOT EXISTS login_linked_at TIMESTAMPTZ;
ALTER TABLE reps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON reps FROM anon, authenticated;
GRANT ALL ON reps TO service_role;

-- The rep code is stamped on the customer (the first one stays) and on the order
ALTER TABLE customers ADD COLUMN IF NOT EXISTS rep_code VARCHAR(20) REFERENCES reps(code) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS rep_code_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rep_code VARCHAR(20) REFERENCES reps(code) ON UPDATE CASCADE ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_customers_rep_code ON customers(rep_code) WHERE rep_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_rep_code ON orders(rep_code) WHERE rep_code IS NOT NULL;

-- Verified first orders on a rep code (20261017_rep_payouts): recorded when the card is charged,
-- one per customer; refunded_at when later fully refunded (same payout week: it drops off)
CREATE TABLE IF NOT EXISTS rep_conversions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  rep_code VARCHAR(20) NOT NULL REFERENCES reps(code) ON UPDATE CASCADE,
  rep_kind VARCHAR(10) NOT NULL CHECK (rep_kind IN ('field', 'driver')),
  territory_id VARCHAR(10) REFERENCES territories(id) ON UPDATE CASCADE ON DELETE SET NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  refunded_at TIMESTAMPTZ,
  -- A lost chargeback (20261218): the commission comes off in that week
  charged_back_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_rep_conversions_captured ON rep_conversions(captured_at);
CREATE INDEX IF NOT EXISTS idx_rep_conversions_territory ON rep_conversions(territory_id, captured_at);
CREATE INDEX IF NOT EXISTS idx_rep_conversions_order ON rep_conversions(order_id);
ALTER TABLE rep_conversions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rep_conversions FROM anon, authenticated;
GRANT ALL ON rep_conversions TO service_role;

-- Chargebacks written off (20261220_rep_write_offs, client 2026-12-20): what a rep who has left
-- still owed at the end of a payout week. Never edited; kept in the history and the CSV.
CREATE TABLE IF NOT EXISTS rep_write_offs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rep_code VARCHAR(20) NOT NULL REFERENCES reps(code) ON UPDATE CASCADE,
  week DATE NOT NULL,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  note TEXT,
  written_off_by UUID REFERENCES customers(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT rep_write_offs_one_per_week UNIQUE (rep_code, week)
);
ALTER TABLE rep_write_offs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rep_write_offs FROM anon, authenticated;
GRANT ALL ON rep_write_offs TO service_role;

-- A/B message tests (20261016_message_tests): each tested message sent, its version, the tap
-- (through /m/<id>) and the booking within 7 days. The texts are in app_settings 'message_tests'.
CREATE TABLE IF NOT EXISTS message_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_key VARCHAR(40) NOT NULL,
  variant CHAR(1) NOT NULL CHECK (variant IN ('A', 'B')),
  customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  channel VARCHAR(10),
  target_url TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  tapped_at TIMESTAMPTZ,
  tap_count INT NOT NULL DEFAULT 0,
  booked_order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  booked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_message_sends_key ON message_sends(message_key, variant, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_sends_customer ON message_sends(customer_id, sent_at DESC);
ALTER TABLE message_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON message_sends FROM anon, authenticated;
GRANT ALL ON message_sends TO service_role;

-- The van wrap, VAN-01 (20261023_van_tracking): van page visits, "Schedule Your Pickup" taps
-- and PICKUP texts (visitor_id: a cookie id, or a keyed hash of the phone for a text), and
-- the source stamped on the order and on the customer's first order
CREATE TABLE IF NOT EXISTS marketing_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source VARCHAR(20) NOT NULL,
  channel VARCHAR(10) NOT NULL CHECK (channel IN ('qr', 'text', 'typed')),
  event VARCHAR(20) NOT NULL CHECK (event IN ('visit', 'book_click', 'text_in')),
  visitor_id VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_marketing_events_source ON marketing_events(source, created_at);
CREATE INDEX IF NOT EXISTS idx_marketing_events_visitor ON marketing_events(visitor_id, event, created_at DESC);
ALTER TABLE marketing_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON marketing_events FROM anon, authenticated;
GRANT ALL ON marketing_events TO service_role;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS marketing_source VARCHAR(20);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS marketing_channel VARCHAR(10);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS marketing_source VARCHAR(20);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS marketing_channel VARCHAR(10);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS marketing_source_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_orders_marketing_source ON orders(marketing_source) WHERE marketing_source IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_marketing_source ON customers(marketing_source) WHERE marketing_source IS NOT NULL;

-- Zone 5 runs per band: dispatched (threshold met or "dispatch anyway") and announced
CREATE TABLE IF NOT EXISTS route_cycles (
  run_date DATE NOT NULL,
  band VARCHAR(1) NOT NULL CHECK (band IN ('A', 'B')),
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dispatched')),
  dispatched_at TIMESTAMPTZ,
  dispatched_by VARCHAR(255),
  notified_at TIMESTAMPTZ,
  -- The Monday evening decision (confirmed or moved a week), once (20261008_zone5_messages)
  decided_at TIMESTAMPTZ,
  PRIMARY KEY (run_date, band)
);
ALTER TABLE route_cycles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON route_cycles FROM anon, authenticated;
GRANT ALL ON route_cycles TO service_role;

-- ZIP codes off the ZIP-to-zone table, placed by driving distance, for review (20261007_zones_v2)
CREATE TABLE IF NOT EXISTS zone_resolution_log (
  zip VARCHAR(5) PRIMARY KEY,
  miles NUMERIC(6, 1),
  zone_id VARCHAR(10) NOT NULL, -- zone_1..zone_5, or 'waitlist'
  band VARCHAR(1),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_zone_resolution_log_seen ON zone_resolution_log(last_seen_at DESC);
ALTER TABLE zone_resolution_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON zone_resolution_log FROM anon, authenticated;
GRANT ALL ON zone_resolution_log TO service_role;

CREATE INDEX IF NOT EXISTS idx_orders_extended_reach_run
  ON orders(pickup_date, extended_reach_band) WHERE extended_reach_band IS NOT NULL;

CREATE OR REPLACE FUNCTION public.create_booking(p JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_key UUID := nullif(p->>'idempotency_key', '')::UUID;
  v_date DATE := (p->'order'->>'pickup_date')::DATE;
  v_window TEXT := p->'order'->>'pickup_window';
  v_customer UUID := (p->'order'->>'customer_id')::UUID;
  v_promo TEXT := nullif(p->'order'->>'promo_code', '');
  v_count INT;
  v_order orders%ROWTYPE;
BEGIN
  -- One booking at a time per pickup day, so capacity checks can't race
  PERFORM pg_advisory_xact_lock(hashtext('f11_booking_' || v_date::TEXT));

  -- Same checkout submitted again: return the order it already created
  IF v_key IS NOT NULL THEN
    SELECT * INTO v_order FROM orders WHERE idempotency_key = v_key;
    IF FOUND THEN
      RETURN jsonb_build_object('ok', true, 'replay', true, 'order', jsonb_build_object(
        'id', v_order.id, 'order_number', v_order.order_number, 'total', v_order.total, 'status', v_order.status,
        'customer_id', v_order.customer_id));
    END IF;
  END IF;

  -- Stops in the window: pickups and deliveries together (client 2026-12-02)
  SELECT count(*) INTO v_count FROM (
    SELECT id FROM orders WHERE pickup_date = v_date AND pickup_window = v_window AND status <> 'cancelled'
    UNION ALL
    SELECT id FROM orders WHERE delivery_date = v_date AND delivery_window = v_window AND status <> 'cancelled'
  ) stops;
  IF v_count >= (p->>'window_capacity')::INT THEN
    RETURN jsonb_build_object('ok', false, 'error', 'window_full');
  END IF;

  IF p->'order'->>'express_tier' = 'express_24hr' THEN
    SELECT count(*) INTO v_count FROM orders
    WHERE pickup_date = v_date AND express_tier = 'express_24hr' AND status <> 'cancelled';
    IF v_count >= (p->>'express_capacity')::INT THEN
      RETURN jsonb_build_object('ok', false, 'error', 'express_full');
    END IF;
  END IF;

  IF v_promo IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM orders WHERE customer_id = v_customer AND promo_code = v_promo AND status <> 'cancelled') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'promo_used');
    END IF;
    IF coalesce((p->>'reserve_promo')::BOOLEAN, false) AND NOT public.reserve_promo_use(v_promo) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'promo_exhausted');
    END IF;
  END IF;

  INSERT INTO orders (
    order_number, customer_id, address_id, status, order_type, pickup_date, pickup_window,
    delivery_date, delivery_window, weight_lbs, subtotal, express_tier, promo_code, discount_amount,
    express_surcharge, environmental_fee, sales_tax, total, payment_id, payment_status,
    square_customer_id, square_card_id, notes, idempotency_key,
    hold_payment_id, hold_amount, hold_expires_at, hold_status,
    payment_terms_accepted_at, payment_terms_version,
    zone_id, distance_miles, extended_reach_band, extended_reach_fee, frequency,
    routine_membership_id
  )
  SELECT
    r.order_number, r.customer_id, r.address_id, 'booked', r.order_type, r.pickup_date, r.pickup_window,
    r.delivery_date, r.delivery_window, r.weight_lbs, r.subtotal, r.express_tier, r.promo_code,
    coalesce(r.discount_amount, 0), coalesce(r.express_surcharge, 0), r.environmental_fee, r.sales_tax,
    r.total, r.payment_id, coalesce(r.payment_status, 'pending'), r.square_customer_id, r.square_card_id,
    r.notes, v_key,
    r.hold_payment_id, r.hold_amount, r.hold_expires_at, coalesce(r.hold_status, 'none'),
    r.payment_terms_accepted_at, r.payment_terms_version,
    r.zone_id, r.distance_miles, r.extended_reach_band, coalesce(r.extended_reach_fee, 0),
    coalesce(r.frequency, 'one_time'),
    r.routine_membership_id
  FROM jsonb_populate_record(NULL::orders, p->'order') r
  RETURNING * INTO v_order;

  INSERT INTO order_items (order_id, garment_type, service_type, quantity, unit_price, subtotal, notes, details, quote_status)
  SELECT v_order.id, i.garment_type, i.service_type, i.quantity, i.unit_price, i.subtotal, i.notes, i.details,
    coalesce(i.quote_status, 'none')
  FROM jsonb_populate_recordset(NULL::order_items, coalesce(p->'items', '[]'::jsonb)) i;

  INSERT INTO order_events (order_id, status, note, triggered_by)
  VALUES (v_order.id, 'booked', p->'event'->>'note', coalesce(p->'event'->>'triggered_by', 'system'));

  RETURN jsonb_build_object('ok', true, 'replay', false, 'order', jsonb_build_object(
    'id', v_order.id, 'order_number', v_order.order_number, 'total', v_order.total, 'status', v_order.status,
    'customer_id', v_order.customer_id));
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.create_booking(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_booking(JSONB) TO service_role;

-- One row per message; replaced the old conversations.messages array
-- (20261005_messages_table.sql, PR-26; conversations dropped in 20261006).
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('web', 'sms', 'whatsapp')),
  direction VARCHAR(10) NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  body TEXT NOT NULL DEFAULT '',
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  stage VARCHAR(50),
  media_url TEXT,
  mode VARCHAR(50), -- simulated, live, ai_reply, ai_escalation, growth_winback ...
  external_id VARCHAR(100), -- Twilio message SID, or the id from the old array
  from_address VARCHAR(100),
  to_address VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_customer_channel ON messages(customer_id, channel, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_order_id ON messages(order_id) WHERE order_id IS NOT NULL;

-- Server writes only; a signed-in customer may read their own messages
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS messages_customer_read ON messages;
CREATE POLICY messages_customer_read ON messages
  FOR SELECT USING (customer_id IN (SELECT id FROM customers WHERE auth_id = auth.uid()));
REVOKE ALL ON messages FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON messages FROM authenticated;

-- Privacy request tools: export and anonymize a customer (20261005_privacy_tools.sql, PR-25).
-- How to use them: supabase/runbooks/privacy-requests.md
CREATE OR REPLACE FUNCTION public.export_customer_data(p_customer_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_result JSONB;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM customers WHERE id = p_customer_id) THEN
    RAISE EXCEPTION 'No customer with id %', p_customer_id;
  END IF;

  SELECT jsonb_build_object(
    'generated_at', now(),
    'customer', (SELECT to_jsonb(c) FROM customers c WHERE c.id = p_customer_id),
    'preferences', (SELECT to_jsonb(p) FROM customer_preferences p WHERE p.customer_id = p_customer_id),
    'addresses', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at)
                           FROM addresses a WHERE a.customer_id = p_customer_id), '[]'::jsonb),
    'orders', coalesce((
      SELECT jsonb_agg(to_jsonb(o) || jsonb_build_object(
        'items', coalesce((SELECT jsonb_agg(to_jsonb(i)) FROM order_items i WHERE i.order_id = o.id), '[]'::jsonb),
        'events', coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.timestamp) FROM order_events e WHERE e.order_id = o.id), '[]'::jsonb),
        'photos', coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.captured_at) FROM garment_photos g WHERE g.order_id = o.id), '[]'::jsonb)
      ) ORDER BY o.created_at)
      FROM orders o WHERE o.customer_id = p_customer_id), '[]'::jsonb),
    'claims', coalesce((SELECT jsonb_agg(to_jsonb(cl) ORDER BY cl.created_at)
                        FROM claims cl WHERE cl.customer_id = p_customer_id), '[]'::jsonb),
    'messages', coalesce((SELECT jsonb_agg(to_jsonb(ms) ORDER BY ms.created_at)
                          FROM messages ms WHERE ms.customer_id = p_customer_id), '[]'::jsonb),
    -- Phase 2: what the field team holds about them, and the waitlist (20261224_prospect_privacy)
    'field_sales', coalesce((SELECT jsonb_agg(public.export_prospect_data(p.id, true) ORDER BY p.created_at)
                             FROM prospects p WHERE p.id = ANY(public.customer_prospects(p_customer_id, true)) AND p.merged_at IS NULL), '[]'::jsonb),
    'consent', coalesce((SELECT jsonb_agg(to_jsonb(cr) - 'captured_by' ORDER BY cr.created_at)
                         FROM consent_records cr WHERE cr.customer_id = p_customer_id), '[]'::jsonb),
    'waitlist', coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.created_at) FROM waitlist w JOIN customers c ON c.id = p_customer_id
                          WHERE public.contact_match(w.full_name, w.phone, w.email, c.full_name, c.phone, c.email) = 'same'), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.anonymize_customer(p_customer_id UUID, p_request_id TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_customer customers%ROWTYPE;
  v_photos TEXT[];
  v_orders INT;
  v_sales JSONB;
  v_waitlist INT;
  v_check JSONB;
BEGIN
  -- First, so that no merge is half way (reading isn't blocked)
  LOCK TABLE prospects IN EXCLUSIVE MODE;
  SELECT * INTO v_customer FROM customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No customer with id %', p_customer_id;
  END IF;
  IF v_customer.role <> 'customer' THEN
    RAISE EXCEPTION 'This is a staff account (%). Remove it from Staff first.', v_customer.role;
  END IF;
  IF EXISTS (SELECT 1 FROM orders WHERE customer_id = p_customer_id AND status NOT IN ('delivered', 'cancelled')) THEN
    RAISE EXCEPTION 'This customer has orders still in progress. Deliver or cancel them first.';
  END IF;

  -- Photo files to delete from Storage (the database only holds their URLs)
  SELECT coalesce(array_agg(DISTINCT url), '{}') INTO v_photos FROM (
    SELECT g.photo_url AS url FROM garment_photos g JOIN orders o ON o.id = g.order_id WHERE o.customer_id = p_customer_id
    UNION ALL
    SELECT unnest(cl.photo_urls) FROM claims cl WHERE cl.customer_id = p_customer_id
  ) urls WHERE url IS NOT NULL AND url <> '';

  DELETE FROM garment_photos g USING orders o WHERE o.id = g.order_id AND o.customer_id = p_customer_id;
  UPDATE claims SET description = '[removed at customer request]', photo_urls = '{}', updated_at = now()
  WHERE customer_id = p_customer_id;
  DELETE FROM messages WHERE customer_id = p_customer_id;
  DELETE FROM customer_preferences WHERE customer_id = p_customer_id;

  -- City, state and ZIP stay: they decide which tax and zone applied to past orders
  UPDATE addresses SET street = '[removed]', unit = NULL, delivery_notes = NULL, lat = NULL, lng = NULL
  WHERE customer_id = p_customer_id;

  -- Orders and their amounts stay for tax records; the card link and free-text notes go
  UPDATE orders SET notes = NULL, square_customer_id = NULL, square_card_id = NULL, updated_at = now()
  WHERE customer_id = p_customer_id;
  GET DIAGNOSTICS v_orders = ROW_COUNT;

  -- Their prospect records and waitlist entries, while the phone and email are still here to match
  -- (20261224_prospect_privacy). The do-not-contact list stays.
  -- Same phone or email but something else differs: possibly another person, so left for a look
  v_check := coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM public.customer_records_to_check(p_customer_id) r), '[]'::jsonb);
  v_sales := public.erase_prospects(public.customer_prospects(p_customer_id, true), true);
  DELETE FROM waitlist w WHERE public.contact_match(w.full_name, w.phone, w.email, v_customer.full_name, v_customer.phone, v_customer.email) = 'same';
  GET DIAGNOSTICS v_waitlist = ROW_COUNT;
  DELETE FROM sign_in_codes WHERE customer_id = p_customer_id;

  UPDATE customers SET
    full_name = 'Deleted customer',
    email = 'deleted-' || id::TEXT || '@deleted.invalid',
    phone = NULL,
    auth_id = NULL,
    sms_consent = false,
    sms_promotions_consent = false,
    sms_consent_at = NULL,
    square_customer_id = NULL,
    updated_at = now()
  WHERE id = p_customer_id;

  INSERT INTO admin_audit_logs (admin_id, admin_email, action, target_type, target_id, details)
  VALUES (NULL, 'database: anonymize_customer', 'customer_anonymized', 'customer', p_customer_id::TEXT,
          jsonb_build_object('request_id', p_request_id, 'orders_kept', v_orders, 'photo_files', cardinality(v_photos),
                             'field_sales', v_sales, 'waitlist', v_waitlist));

  RETURN jsonb_build_object(
    'customer_id', p_customer_id,
    'orders_kept', v_orders,
    'field_sales_erased', v_sales,
    'waitlist_deleted', v_waitlist,
    'check_by_hand', v_check,
    'delete_login_user_id', v_customer.auth_id,
    'delete_square_customer_id', v_customer.square_customer_id,
    'delete_photo_files', to_jsonb(v_photos)
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.export_customer_data(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.anonymize_customer(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_customer_data(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.anonymize_customer(UUID, TEXT) TO service_role;

-- ============================================================
-- Phase 2, Milestone 1 foundations (20261219_sales_foundations)
-- ============================================================
-- 1. The sales manager role
ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_role_check;
ALTER TABLE public.customers ADD CONSTRAINT customers_role_check
  CHECK (role IN ('customer', 'staff', 'admin', 'driver', 'intake_staff', 'rep', 'sales_manager'));

-- 2a. Named areas inside a territory, for daily assignments (no map shapes: Phase 3)
CREATE TABLE IF NOT EXISTS public.neighbourhoods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  territory_id VARCHAR(10) NOT NULL REFERENCES public.territories(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  name VARCHAR(120) NOT NULL,
  zips VARCHAR(5)[] NOT NULL DEFAULT '{}',
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (territory_id, name)
);

-- 2b. One associate, one day, one area, with targets
CREATE TABLE IF NOT EXISTS public.sales_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_date DATE NOT NULL,
  associate_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  rep_code VARCHAR(20) REFERENCES public.reps(code) ON UPDATE CASCADE,
  territory_id VARCHAR(10) NOT NULL REFERENCES public.territories(id) ON UPDATE CASCADE,
  neighbourhood_id UUID REFERENCES public.neighbourhoods(id) ON DELETE SET NULL,
  target_doors INT NOT NULL DEFAULT 0 CHECK (target_doors >= 0),
  target_prospects INT NOT NULL DEFAULT 0 CHECK (target_prospects >= 0),
  target_bookings INT NOT NULL DEFAULT 0 CHECK (target_bookings >= 0),
  notes TEXT,
  created_by VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  blocks INTEGER[] NOT NULL DEFAULT '{}' -- the area's blocks planned that day; empty: the whole area
);
-- One plan per associate, day and area (a blank area is the whole territory, counted once)
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_assignments_day
  ON public.sales_assignments (associate_id, assignment_date, COALESCE(neighbourhood_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_sales_assignments_date ON public.sales_assignments (assignment_date);

-- 2c. A person who isn't a customer yet; needs a phone or an email
CREATE TABLE IF NOT EXISTS public.prospects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID UNIQUE,
  full_name VARCHAR(255) NOT NULL,
  phone VARCHAR(20),
  email VARCHAR(255),
  street VARCHAR(255),
  unit VARCHAR(50),
  city VARCHAR(100),
  state VARCHAR(2),
  zip VARCHAR(5),
  home_key VARCHAR(200),
  territory_id VARCHAR(10) REFERENCES public.territories(id) ON UPDATE CASCADE ON DELETE SET NULL,
  stage VARCHAR(20) NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new', 'contacted', 'follow_up', 'booked', 'customer', 'not_interested', 'do_not_contact')),
  interest VARCHAR(120), -- keys from PROSPECT_INTERESTS joined by commas
  source VARCHAR(20) NOT NULL DEFAULT 'door' CHECK (source IN ('door', 'event', 'partnership', 'referral')),
  owner_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  rep_code VARCHAR(20) REFERENCES public.reps(code) ON UPDATE CASCADE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  duplicate_of UUID REFERENCES public.prospects(id) ON DELETE SET NULL,
  merged_at TIMESTAMPTZ,
  merged_by UUID REFERENCES public.customers(id) ON DELETE SET NULL,  -- a manager's merge (20261223)
  is_test BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  erased_at TIMESTAMPTZ,  -- a privacy request, or the 18 months without contact (20261224)
  CONSTRAINT prospects_contact_check CHECK (phone IS NOT NULL OR email IS NOT NULL OR erased_at IS NOT NULL),
  CONSTRAINT prospects_email_lower CHECK (email IS NULL OR email = lower(email))
);
CREATE INDEX IF NOT EXISTS idx_prospects_phone ON public.prospects (phone) WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prospects_email ON public.prospects (email) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prospects_home_key ON public.prospects (home_key) WHERE home_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prospects_owner ON public.prospects (owner_id);
CREATE INDEX IF NOT EXISTS idx_prospects_stage ON public.prospects (stage);
CREATE INDEX IF NOT EXISTS idx_prospects_customer ON public.prospects (customer_id) WHERE customer_id IS NOT NULL;

-- 2d. One knock on one door
CREATE TABLE IF NOT EXISTS public.sales_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID UNIQUE NOT NULL,
  associate_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  assignment_id UUID REFERENCES public.sales_assignments(id) ON DELETE SET NULL,
  prospect_id UUID REFERENCES public.prospects(id) ON DELETE SET NULL,
  street VARCHAR(255),
  unit VARCHAR(50),
  zip VARCHAR(5),
  home_key VARCHAR(200),
  territory_id VARCHAR(10) REFERENCES public.territories(id) ON UPDATE CASCADE ON DELETE SET NULL,
  outcome VARCHAR(20) NOT NULL
    CHECK (outcome IN ('not_home', 'not_interested', 'interested', 'booked', 'existing_customer', 'do_not_knock', 'callback')),
  notes TEXT,
  is_test BOOLEAN NOT NULL DEFAULT false,
  recorded_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sales_visits_associate ON public.sales_visits (associate_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_sales_visits_home_key ON public.sales_visits (home_key) WHERE home_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_visits_recorded ON public.sales_visits (recorded_at);

-- 2e. Starter bags and printed pieces, and who handed out what
CREATE TABLE IF NOT EXISTS public.sales_materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL UNIQUE,
  unit_cost NUMERIC(10, 2) CHECK (unit_cost >= 0), -- NULL: not set
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.material_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID UNIQUE,
  material_id UUID NOT NULL REFERENCES public.sales_materials(id) ON DELETE RESTRICT,
  quantity INT NOT NULL CHECK (quantity >= 1),
  associate_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  kind VARCHAR(10) NOT NULL CONSTRAINT material_issues_kind_check CHECK (kind IN ('stock_in', 'handed_out', 'returned')),
  prospect_id UUID REFERENCES public.prospects(id) ON DELETE SET NULL,
  visit_id UUID REFERENCES public.sales_visits(id) ON DELETE SET NULL,
  created_by VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- 20261222_material_handouts: the address when there's no prospect or visit, and the phone's time
  street VARCHAR(255),
  unit VARCHAR(50),
  zip VARCHAR(5),
  home_key VARCHAR(200),
  territory_id VARCHAR(10) REFERENCES public.territories(id) ON UPDATE CASCADE ON DELETE SET NULL,
  is_test BOOLEAN NOT NULL DEFAULT false,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_material_issues_associate ON public.material_issues (associate_id, material_id);
CREATE INDEX IF NOT EXISTS idx_material_issues_recorded ON public.material_issues (recorded_at) WHERE kind = 'handed_out';
-- The id is fixed: the "Handed out a starter bag" tick uses it (lib/sales-materials.ts)
INSERT INTO public.sales_materials (id, name, unit_cost)
VALUES ('5b000000-0000-4000-8000-000000000001', 'Starter bag', NULL)
ON CONFLICT DO NOTHING;
CREATE OR REPLACE VIEW public.material_stock WITH (security_invoker = true) AS
SELECT
  associate_id,
  material_id,
  COALESCE(SUM(quantity) FILTER (WHERE kind = 'stock_in'), 0)::INT AS given,
  COALESCE(SUM(quantity) FILTER (WHERE kind = 'handed_out'), 0)::INT AS handed_out,
  COALESCE(SUM(quantity) FILTER (WHERE kind = 'returned'), 0)::INT AS returned
FROM public.material_issues
GROUP BY associate_id, material_id;
REVOKE ALL ON public.material_stock FROM anon, authenticated;
GRANT SELECT ON public.material_stock TO service_role;

-- 2f. Follow-ups by phone, email or a return visit (texts wait for the A2P update)
CREATE TABLE IF NOT EXISTS public.follow_ups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID UNIQUE,
  prospect_id UUID NOT NULL REFERENCES public.prospects(id) ON DELETE CASCADE,
  owner_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  due_at TIMESTAMPTZ NOT NULL,
  channel VARCHAR(10) NOT NULL CHECK (channel IN ('phone', 'email', 'visit')),
  status VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  outcome TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_follow_ups_open ON public.follow_ups (owner_id, due_at) WHERE status = 'open';

-- 2g. Consent: rows are only ever added. The current consent for a channel is the newest row.
CREATE TABLE IF NOT EXISTS public.consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prospect_id UUID REFERENCES public.prospects(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE,
  channel VARCHAR(10) NOT NULL CHECK (channel IN ('phone', 'email', 'sms')),
  purpose VARCHAR(20) NOT NULL DEFAULT 'marketing' CHECK (purpose IN ('marketing')),
  granted BOOLEAN NOT NULL,
  wording_version VARCHAR(20) NOT NULL,
  method VARCHAR(20) NOT NULL CHECK (method IN ('in_person', 'web_form', 'email_link', 'sms_keyword', 'staff')),
  captured_by UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT consent_records_subject_check CHECK ((prospect_id IS NOT NULL) <> (customer_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_consent_prospect ON public.consent_records (prospect_id, channel, created_at DESC) WHERE prospect_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_consent_customer ON public.consent_records (customer_id, channel, created_at DESC) WHERE customer_id IS NOT NULL;

-- Never edited: an UPDATE is refused. A DELETE (directly or by a cascade from a prospect or
-- customer) is refused too, unless the session first runs SET LOCAL app.consent_delete = 'on':
-- only the privacy-request tool and the test-data cleanup runbook do that.
CREATE OR REPLACE FUNCTION public.consent_records_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'consent_records are only ever added: record a new row instead';
  END IF;
  IF current_setting('app.consent_delete', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'consent_records are only removed by a privacy request';
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS trg_consent_records_append_only ON public.consent_records;
CREATE TRIGGER trg_consent_records_append_only
  BEFORE UPDATE OR DELETE ON public.consent_records
  FOR EACH ROW EXECUTE FUNCTION public.consent_records_append_only();

-- 2h. Do-not-contact list: phone (E.164), email (lower case) or address (home_key)
CREATE TABLE IF NOT EXISTS public.contact_suppressions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('phone', 'email', 'address')),
  value VARCHAR(255) NOT NULL,
  reason VARCHAR(20) NOT NULL CHECK (reason IN ('opt_out', 'do_not_knock', 'complaint', 'staff')),
  source VARCHAR(40) NOT NULL,
  created_by VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, value)
);

-- 3. Which prospect a booking came from
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS prospect_id UUID REFERENCES public.prospects(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_orders_prospect ON public.orders (prospect_id) WHERE prospect_id IS NOT NULL;

-- Server only: no access for anon or signed-in users; every read and write goes through an API
-- route that checks the role (verifyApiAuth) and limits an associate to their own rows.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['neighbourhoods', 'sales_assignments', 'prospects', 'sales_visits', 'sales_materials',
                           'material_issues', 'follow_ups', 'consent_records', 'contact_suppressions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- ============================================================
-- Merging duplicate prospects (20261223_merge_prospects)
-- ============================================================
-- Merges p_remove into p_keep. Returns {"status": "merged" | "already" | "refused", ...}.
--   - Contact details: blanks on the kept record are filled, nothing is overwritten.
--   - Visits, hand-outs, follow-ups and bookings move to it; open follow-ups go to its associate.
--   - Consent is about a phone number or an email: the other record's rows are copied, with their
--     own date, wording and associate, only when the kept record has that same number or email.
--     The newest row is the current answer, as everywhere else. Rows are never edited.
--   - Do not contact on either record (the stage, or the phone, email or address on the list) wins, and
--     covers both records' details.
--   - Not interested gives way to a follow-up still planned on the other record.
--   - The audit log row is written in the same transaction.
CREATE OR REPLACE FUNCTION public.merge_prospects(p_keep UUID, p_remove UUID, p_by UUID, p_by_email TEXT, p_ip TEXT, p_wording_version TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  k public.prospects%ROWTYPE;
  r public.prospects%ROWTYPE;
  v_dnc BOOLEAN;
  v_stage TEXT;
  v_filled TEXT[] := '{}';
  v_consent INT;
  v_visits INT;
  v_handouts INT;
  v_follow_ups INT;
  v_orders INT;
  v_result JSONB;
BEGIN
  IF p_keep IS NULL OR p_remove IS NULL OR p_keep = p_remove THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_found');
  END IF;
  -- Always locked in the same order, so two merges at once can't block each other
  PERFORM 1 FROM public.prospects WHERE id IN (p_keep, p_remove) ORDER BY id FOR UPDATE;
  SELECT * INTO k FROM public.prospects WHERE id = p_keep;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'not_found'); END IF;
  SELECT * INTO r FROM public.prospects WHERE id = p_remove;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'not_found'); END IF;

  IF r.merged_at IS NOT NULL AND r.duplicate_of = k.id THEN RETURN jsonb_build_object('status', 'already'); END IF;
  IF r.merged_at IS NOT NULL OR k.merged_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'already_merged');
  END IF;
  IF r.duplicate_of IS DISTINCT FROM k.id AND k.duplicate_of IS DISTINCT FROM r.id THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_flagged');
  END IF;
  IF r.is_test <> k.is_test THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'test_and_real'); END IF;
  IF r.customer_id IS NOT NULL AND k.customer_id IS NOT NULL AND r.customer_id <> k.customer_id THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'two_customers');
  END IF;

  v_dnc := 'do_not_contact' IN (k.stage, r.stage) OR EXISTS (
    SELECT 1 FROM public.contact_suppressions s
    WHERE (s.kind = 'phone' AND s.value IN (k.phone, r.phone)) OR (s.kind = 'email' AND s.value IN (k.email, r.email))
      OR (s.kind = 'address' AND s.value IN (k.home_key, r.home_key))
  );

  -- Contact details: fill the blanks (the address as a whole)
  IF k.phone IS NULL AND r.phone IS NOT NULL THEN k.phone := r.phone; v_filled := v_filled || 'phone'::TEXT; END IF;
  IF k.email IS NULL AND r.email IS NOT NULL THEN k.email := r.email; v_filled := v_filled || 'email'::TEXT; END IF;
  IF k.street IS NULL AND r.street IS NOT NULL THEN
    k.street := r.street; k.unit := r.unit; k.city := r.city; k.state := r.state; k.zip := r.zip;
    k.home_key := r.home_key; k.territory_id := r.territory_id;
    v_filled := v_filled || 'address'::TEXT;
  END IF;
  IF k.interest IS NULL AND r.interest IS NOT NULL THEN k.interest := r.interest; v_filled := v_filled || 'interest'::TEXT; END IF;
  k.customer_id := COALESCE(k.customer_id, r.customer_id);
  k.owner_id := COALESCE(k.owner_id, r.owner_id);
  k.rep_code := COALESCE(k.rep_code, r.rep_code);

  -- Everything that hangs on the other record
  UPDATE public.sales_visits SET prospect_id = k.id WHERE prospect_id = r.id;
  GET DIAGNOSTICS v_visits = ROW_COUNT;
  UPDATE public.material_issues SET prospect_id = k.id WHERE prospect_id = r.id;
  GET DIAGNOSTICS v_handouts = ROW_COUNT;
  UPDATE public.orders SET prospect_id = k.id WHERE prospect_id = r.id;
  GET DIAGNOSTICS v_orders = ROW_COUNT;
  UPDATE public.follow_ups
    SET prospect_id = k.id, owner_id = CASE WHEN status = 'open' THEN k.owner_id ELSE owner_id END
    WHERE prospect_id = r.id;
  GET DIAGNOSTICS v_follow_ups = ROW_COUNT;

  INSERT INTO public.consent_records (prospect_id, channel, purpose, granted, wording_version, method, captured_by, created_at)
    SELECT k.id, c.channel, c.purpose, c.granted, c.wording_version, c.method, c.captured_by, c.created_at
    FROM public.consent_records c
    WHERE c.prospect_id = r.id
      AND ((c.channel IN ('phone', 'sms') AND r.phone = k.phone) OR (c.channel = 'email' AND r.email = k.email));
  GET DIAGNOSTICS v_consent = ROW_COUNT;

  -- The stage: do not contact, then customer, then booked; otherwise the kept record's own
  -- (its own follow-ups were closed when it became Not interested, so an open one is the other's)
  v_stage := CASE
    WHEN v_dnc THEN 'do_not_contact'
    WHEN 'customer' IN (k.stage, r.stage) THEN 'customer'
    WHEN 'booked' IN (k.stage, r.stage) THEN 'booked'
    ELSE k.stage
  END;
  IF v_stage IN ('new', 'contacted', 'not_interested') THEN
    IF EXISTS (SELECT 1 FROM public.follow_ups WHERE prospect_id = k.id AND status = 'open') THEN v_stage := 'follow_up';
    ELSIF v_stage = 'new' AND r.stage = 'contacted' THEN v_stage := 'contacted';
    END IF;
  ELSIF v_stage <> 'follow_up' THEN
    UPDATE public.follow_ups
      SET status = 'cancelled', completed_at = NOW(),
          outcome = CASE WHEN v_stage = 'customer' THEN 'not_contactable' ELSE v_stage END
      WHERE prospect_id = k.id AND status = 'open';
  END IF;

  IF v_dnc THEN
    INSERT INTO public.contact_suppressions (kind, value, reason, source, created_by)
      SELECT x.kind, x.value, x.reason, 'merge', p_by::TEXT
      FROM (VALUES
        ('phone', k.phone, 'opt_out'), ('phone', r.phone, 'opt_out'),
        ('email', k.email, 'opt_out'), ('email', r.email, 'opt_out'),
        ('address', k.home_key, 'do_not_knock'), ('address', r.home_key, 'do_not_knock')
      ) AS x(kind, value, reason)
      WHERE x.value IS NOT NULL
      ON CONFLICT (kind, value) DO NOTHING;
    -- The withdrawal, on any channel whose newest answer is still yes
    INSERT INTO public.consent_records (prospect_id, channel, granted, wording_version, method, captured_by)
      SELECT k.id, l.channel, false, p_wording_version, 'staff', p_by
      FROM (SELECT DISTINCT ON (c.channel) c.channel, c.granted FROM public.consent_records c
            WHERE c.prospect_id = k.id ORDER BY c.channel, c.created_at DESC) l
      WHERE l.granted;
  END IF;

  -- Records already merged into the other one, or flagged against it, now point at the kept one
  UPDATE public.prospects SET duplicate_of = k.id WHERE duplicate_of = r.id AND id <> k.id;

  UPDATE public.prospects SET merged_at = NOW(), merged_by = p_by, duplicate_of = k.id, updated_at = NOW() WHERE id = r.id;
  UPDATE public.prospects SET
    phone = k.phone, email = k.email, street = k.street, unit = k.unit, city = k.city, state = k.state, zip = k.zip,
    home_key = k.home_key, territory_id = k.territory_id, interest = k.interest, customer_id = k.customer_id,
    owner_id = k.owner_id, rep_code = k.rep_code, stage = v_stage, updated_at = NOW(),
    -- A flag against the merged record is settled; one either record had against a third stays
    duplicate_of = NULLIF(COALESCE(NULLIF(k.duplicate_of, r.id), r.duplicate_of), k.id)
    WHERE id = k.id;

  v_result := jsonb_build_object('merged_id', r.id, 'stage', v_stage, 'filled', to_jsonb(v_filled), 'consent', v_consent,
    'visits', v_visits, 'hand_outs', v_handouts, 'follow_ups', v_follow_ups, 'orders', v_orders,
    'kept_owner', k.owner_id, 'from', r.owner_id);
  INSERT INTO public.admin_audit_logs (admin_id, admin_email, action, target_type, target_id, details, ip_address)
    VALUES (p_by, COALESCE(p_by_email, 'unknown'), 'sales.prospect.merge', 'prospect', k.id::TEXT, v_result, p_ip);
  RETURN jsonb_build_object('status', 'merged') || v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.merge_prospects(UUID, UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_prospects(UUID, UUID, UUID, TEXT, TEXT, TEXT) TO service_role;

-- ============================================================
-- Privacy tools for prospects (20261224_prospect_privacy)
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_prospects_duplicate_of ON public.prospects(duplicate_of) WHERE duplicate_of IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_visits_prospect ON public.sales_visits(prospect_id) WHERE prospect_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_material_issues_prospect ON public.material_issues(prospect_id) WHERE prospect_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_follow_ups_prospect ON public.follow_ups(prospect_id);

-- Once erased, a prospect's details never come back: whatever a late update from a phone or an
-- old screen writes, the row keeps no name, contact or address. It isn't an error, so the phone's
-- queue carries on.
CREATE OR REPLACE FUNCTION public.prospects_stay_erased() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.erased_at := OLD.erased_at;
  NEW.stage := OLD.stage;
  NEW.full_name := 'Deleted person';
  NEW.phone := NULL; NEW.email := NULL; NEW.street := NULL; NEW.unit := NULL; NEW.city := NULL;
  NEW.home_key := NULL; NEW.interest := NULL; NEW.duplicate_of := CASE WHEN OLD.merged_at IS NULL THEN NULL ELSE OLD.duplicate_of END;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_prospects_stay_erased ON public.prospects;
CREATE TRIGGER trg_prospects_stay_erased
  BEFORE UPDATE ON public.prospects
  FOR EACH ROW WHEN (OLD.erased_at IS NOT NULL) EXECUTE FUNCTION public.prospects_stay_erased();

-- The same person's records: the one in use, and every one merged into it.
CREATE OR REPLACE FUNCTION public.prospect_group(p_prospect_id UUID) RETURNS UUID[]
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE up AS (
    SELECT p.id, p.merged_at, p.duplicate_of FROM public.prospects p WHERE p.id = p_prospect_id
    UNION
    SELECT p.id, p.merged_at, p.duplicate_of FROM public.prospects p JOIN up ON p.id = up.duplicate_of AND up.merged_at IS NOT NULL
  ), down AS (
    SELECT up.id FROM up
    UNION
    SELECT p.id FROM public.prospects p JOIN down ON p.duplicate_of = down.id AND p.merged_at IS NOT NULL
  )
  SELECT coalesce(array_agg(down.id ORDER BY down.id), '{}') FROM down;
$$;

-- Whether two records say they're the same person: 'same' when the phone or email matches and
-- nothing disagrees (the other one, or the first name), 'check' when one matches but something is
-- different (a couple sharing a phone), null when neither matches. A missing phone or email never
-- matches anything.
CREATE OR REPLACE FUNCTION public.contact_match(p_name1 TEXT, p_phone1 TEXT, p_email1 TEXT, p_name2 TEXT, p_phone2 TEXT, p_email2 TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN NOT (coalesce(x.p1 = x.p2, false) OR coalesce(x.e1 = x.e2, false)) THEN NULL
    WHEN x.p1 <> x.p2 OR x.e1 <> x.e2 OR x.n1 <> x.n2 THEN 'check'
    ELSE 'same' END
  FROM (SELECT public.normalize_phone_e164(p_phone1) AS p1, public.normalize_phone_e164(p_phone2) AS p2,
               NULLIF(lower(trim(p_email1)), '') AS e1, NULLIF(lower(trim(p_email2)), '') AS e2,
               coalesce(lower(split_part(trim(p_name1), ' ', 1)), '') AS n1, coalesce(lower(split_part(trim(p_name2), ' ', 1)), '') AS n2) x;
$$;

-- A customer's own prospect records: linked to them, or with their phone or email, and the
-- records merged with those. p_sure: true gives the ones that are certainly theirs, false the
-- ones someone must look at first: a phone, email or first name differs, or another customer is
-- linked, on any record of the group.
CREATE OR REPLACE FUNCTION public.customer_prospects(p_customer_id UUID, p_sure BOOLEAN) RETURNS UUID[]
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS (
    SELECT c.id, public.normalize_phone_e164(c.phone) AS phone, lower(c.email) AS email, lower(split_part(trim(c.full_name), ' ', 1)) AS first_name
    FROM public.customers c WHERE c.id = p_customer_id
  ), found AS (
    SELECT p.id FROM public.prospects p, me
    WHERE p.erased_at IS NULL AND (p.customer_id = me.id OR p.phone = me.phone OR p.email = me.email)
  ), groups AS (
    SELECT DISTINCT public.prospect_group(found.id) AS ids FROM found
  ), judged AS (
    SELECT g.ids, NOT EXISTS (
      SELECT 1 FROM public.prospects x, me WHERE x.id = ANY(g.ids) AND x.erased_at IS NULL
        AND (x.customer_id <> me.id OR x.phone <> me.phone OR x.email <> me.email
          OR lower(split_part(trim(x.full_name), ' ', 1)) IS DISTINCT FROM me.first_name)) AS sure
    FROM groups g
  )
  SELECT coalesce(array_agg(DISTINCT i.id), '{}') FROM judged CROSS JOIN LATERAL unnest(judged.ids) AS i(id) WHERE judged.sure = p_sure;
$$;

-- What the customer tools leave alone because it may be another person, for someone to look at.
-- For the office only: never send it to the customer.
CREATE OR REPLACE FUNCTION public.customer_records_to_check(p_customer_id UUID)
RETURNS TABLE (kind TEXT, id UUID, name TEXT, phone TEXT, email TEXT, merged_into UUID, linked_customer UUID)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT 'prospect', p.id, p.full_name::TEXT, p.phone::TEXT, p.email::TEXT, CASE WHEN p.merged_at IS NOT NULL THEN p.duplicate_of END, p.customer_id
    FROM public.prospects p WHERE p.id = ANY(public.customer_prospects(p_customer_id, false))
  UNION ALL
  SELECT 'waitlist', w.id, w.full_name::TEXT, w.phone::TEXT, w.email::TEXT, NULL, NULL
    FROM public.waitlist w JOIN public.customers c ON c.id = p_customer_id
    WHERE public.contact_match(w.full_name, w.phone, w.email, c.full_name, c.phone, c.email) = 'check';
$$;

-- Privacy requests, step 1: everyone with this phone or email. Changes nothing.
CREATE OR REPLACE FUNCTION public.find_person_records(p_phone TEXT DEFAULT NULL, p_email TEXT DEFAULT NULL)
RETURNS TABLE (kind TEXT, id UUID, name TEXT, phone TEXT, email TEXT, address TEXT, note TEXT, created_at TIMESTAMPTZ)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH asked AS (
    SELECT public.normalize_phone_e164(NULLIF(trim(p_phone), '')) AS phone, NULLIF(lower(trim(p_email)), '') AS email
  )
  SELECT 'customer', c.id, c.full_name::TEXT, c.phone::TEXT, c.email::TEXT, NULL::TEXT, c.role::TEXT, c.created_at
    FROM public.customers c, asked a WHERE public.normalize_phone_e164(c.phone) = a.phone OR lower(c.email) = a.email
  UNION ALL
  SELECT 'prospect', p.id, p.full_name::TEXT, p.phone::TEXT, p.email::TEXT, concat_ws(', ', p.street, p.unit, p.zip),
      concat_ws(', ', p.stage, CASE WHEN p.merged_at IS NOT NULL THEN 'merged into ' || p.duplicate_of END,
        CASE WHEN p.customer_id IS NOT NULL THEN 'customer ' || p.customer_id END), p.created_at
    FROM public.prospects p, asked a WHERE p.phone = a.phone OR p.email = a.email
  UNION ALL
  SELECT 'waitlist', w.id, w.full_name::TEXT, w.phone::TEXT, w.email::TEXT, concat_ws(', ', w.street, w.zip), NULL, w.created_at
    FROM public.waitlist w, asked a WHERE public.normalize_phone_e164(w.phone) = a.phone OR lower(w.email) = a.email
  UNION ALL
  SELECT 'do not contact', s.id, NULL, CASE WHEN s.kind = 'phone' THEN s.value END, CASE WHEN s.kind = 'email' THEN s.value END, NULL, s.reason::TEXT, s.created_at
    FROM public.contact_suppressions s, asked a WHERE (s.kind = 'phone' AND s.value = a.phone) OR (s.kind = 'email' AND s.value = a.email)
  ORDER BY 1, 8;
$$;

-- Privacy requests: everything kept about one prospect, merged records included, as one JSON
-- document for that person. Staff ids are left out. Refused for a record linked to a customer,
-- unless p_customer_ok says it's known to be the same person.
CREATE OR REPLACE FUNCTION public.export_prospect_data(p_prospect_id UUID, p_customer_ok BOOLEAN DEFAULT false) RETURNS JSONB
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_ids UUID[] := public.prospect_group(p_prospect_id);
  v_hide TEXT[] := ARRAY['client_id', 'owner_id', 'associate_id', 'captured_by', 'created_by', 'merged_by', 'assignment_id', 'rep_code', 'is_test'];
BEGIN
  IF cardinality(v_ids) = 0 THEN RAISE EXCEPTION 'No prospect with id %', p_prospect_id; END IF;
  IF NOT p_customer_ok AND EXISTS (SELECT 1 FROM public.prospects WHERE id = ANY(v_ids) AND customer_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Nothing done: this record is linked to %. Use the customer steps in privacy-requests.md, or pass true once you know it is the same person.',
      (SELECT string_agg(DISTINCT 'customer ' || c.id || ' (' || c.full_name || ')', ', ') FROM public.prospects p JOIN public.customers c ON c.id = p.customer_id WHERE p.id = ANY(v_ids));
  END IF;
  RETURN jsonb_build_object(
    'generated_at', now(),
    'details', (SELECT jsonb_agg(to_jsonb(p) - v_hide ORDER BY p.created_at) FROM public.prospects p WHERE p.id = ANY(v_ids)),
    'visits', coalesce((SELECT jsonb_agg(to_jsonb(v) - v_hide ORDER BY v.recorded_at) FROM public.sales_visits v WHERE v.prospect_id = ANY(v_ids)), '[]'::jsonb),
    'follow_ups', coalesce((SELECT jsonb_agg(to_jsonb(f) - v_hide ORDER BY f.due_at) FROM public.follow_ups f WHERE f.prospect_id = ANY(v_ids)), '[]'::jsonb),
    'consent', coalesce((SELECT jsonb_agg(to_jsonb(c) - v_hide ORDER BY c.created_at) FROM public.consent_records c WHERE c.prospect_id = ANY(v_ids)), '[]'::jsonb),
    'materials', coalesce((SELECT jsonb_agg(to_jsonb(m) - v_hide || jsonb_build_object('item', i.name) ORDER BY m.recorded_at)
                           FROM public.material_issues m JOIN public.sales_materials i ON i.id = m.material_id WHERE m.prospect_id = ANY(v_ids)), '[]'::jsonb),
    'do_not_contact', coalesce((SELECT jsonb_agg(to_jsonb(s) - v_hide ORDER BY s.created_at) FROM public.contact_suppressions s
                                WHERE EXISTS (SELECT 1 FROM public.prospects p WHERE p.id = ANY(v_ids)
                                  AND ((s.kind = 'phone' AND s.value = p.phone) OR (s.kind = 'email' AND s.value = p.email) OR (s.kind = 'address' AND s.value = p.home_key)))), '[]'::jsonb)
  );
END;
$$;

-- What erasing does to prospect records, used by the three functions below. The rows stay without
-- anything that says who they were, so past reports don't change. Consent rows (no name or number
-- in them) and the do-not-contact list stay. p_same_home also clears visits and hand-outs at the
-- same address (the same home_key and street as written) that were never linked to anyone.
CREATE OR REPLACE FUNCTION public.erase_prospects(p_ids UUID[], p_same_home BOOLEAN) RETURNS JSONB
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_more INT;
  v_prospects INT;
  v_visits INT;
  v_materials INT;
BEGIN
  PERFORM 1 FROM public.prospects WHERE id = ANY(p_ids) ORDER BY id FOR UPDATE;
  -- Two steps each, so each one uses its index. home_key alone isn't enough for the second:
  -- "123 El Dorado" and "123 El Camino" share one, so the street as written must match too.
  UPDATE public.sales_visits SET street = NULL, unit = NULL, home_key = NULL, notes = NULL WHERE prospect_id = ANY(p_ids);
  GET DIAGNOSTICS v_visits = ROW_COUNT;
  UPDATE public.material_issues SET street = NULL, unit = NULL, home_key = NULL WHERE prospect_id = ANY(p_ids);
  GET DIAGNOSTICS v_materials = ROW_COUNT;
  IF p_same_home THEN
    UPDATE public.sales_visits v SET street = NULL, unit = NULL, home_key = NULL, notes = NULL
      FROM (SELECT DISTINCT home_key, street FROM public.prospects WHERE id = ANY(p_ids) AND home_key IS NOT NULL) h
      WHERE v.prospect_id IS NULL AND v.home_key = h.home_key
        AND lower(regexp_replace(v.street, '[^A-Za-z0-9]', '', 'g')) = lower(regexp_replace(h.street, '[^A-Za-z0-9]', '', 'g'));
    GET DIAGNOSTICS v_more = ROW_COUNT;
    v_visits := v_visits + v_more;
    UPDATE public.material_issues m SET street = NULL, unit = NULL, home_key = NULL
      FROM (SELECT DISTINCT home_key, street FROM public.prospects WHERE id = ANY(p_ids) AND home_key IS NOT NULL) h
      WHERE m.prospect_id IS NULL AND m.home_key = h.home_key
        AND lower(regexp_replace(m.street, '[^A-Za-z0-9]', '', 'g')) = lower(regexp_replace(h.street, '[^A-Za-z0-9]', '', 'g'));
    GET DIAGNOSTICS v_more = ROW_COUNT;
    v_materials := v_materials + v_more;
  END IF;
  UPDATE public.follow_ups SET status = 'cancelled', outcome = 'erased', completed_at = NOW()
    WHERE prospect_id = ANY(p_ids) AND status = 'open';
  -- "reached: <what the associate noted>" keeps only the outcome
  UPDATE public.follow_ups SET outcome = split_part(outcome, ':', 1) WHERE prospect_id = ANY(p_ids) AND outcome LIKE '%:%';
  -- A possible duplicate of someone erased has nothing left to compare with
  UPDATE public.prospects SET duplicate_of = NULL WHERE duplicate_of = ANY(p_ids) AND merged_at IS NULL;
  UPDATE public.prospects SET
      full_name = 'Deleted person', phone = NULL, email = NULL, street = NULL, unit = NULL, city = NULL, home_key = NULL, interest = NULL,
      duplicate_of = CASE WHEN merged_at IS NULL THEN NULL ELSE duplicate_of END, erased_at = NOW(), updated_at = NOW()
    WHERE id = ANY(p_ids) AND erased_at IS NULL;
  GET DIAGNOSTICS v_prospects = ROW_COUNT;
  RETURN jsonb_build_object('prospects', v_prospects, 'visits', v_visits, 'hand_outs', v_materials);
END;
$$;

-- Privacy requests: erase one prospect, and the records merged with it. Can't be undone.
-- Refused for a record linked to a customer, unless p_customer_ok says it's the same person.
CREATE OR REPLACE FUNCTION public.anonymize_prospect(p_prospect_id UUID, p_request_id TEXT DEFAULT NULL, p_customer_ok BOOLEAN DEFAULT false) RETURNS JSONB
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_ids UUID[];
  v_customers UUID[];
  v_result JSONB;
BEGIN
  -- Nobody can merge anything while this runs, so no record is missed
  LOCK TABLE public.prospects IN EXCLUSIVE MODE;
  v_ids := public.prospect_group(p_prospect_id);
  IF cardinality(v_ids) = 0 THEN RAISE EXCEPTION 'No prospect with id %', p_prospect_id; END IF;
  IF NOT p_customer_ok AND EXISTS (SELECT 1 FROM public.prospects WHERE id = ANY(v_ids) AND customer_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Nothing done: this record is linked to %. Use the customer steps in privacy-requests.md, or pass true once you know it is the same person.',
      (SELECT string_agg(DISTINCT 'customer ' || c.id || ' (' || c.full_name || ')', ', ') FROM public.prospects p JOIN public.customers c ON c.id = p.customer_id WHERE p.id = ANY(v_ids));
  END IF;
  SELECT coalesce(array_agg(DISTINCT customer_id) FILTER (WHERE customer_id IS NOT NULL), '{}') INTO v_customers
    FROM public.prospects WHERE id = ANY(v_ids);
  v_result := public.erase_prospects(v_ids, true);
  INSERT INTO public.admin_audit_logs (admin_id, admin_email, action, target_type, target_id, details)
    VALUES (NULL, 'database: anonymize_prospect', 'prospect_anonymized', 'prospect', p_prospect_id::TEXT, v_result || jsonb_build_object('request_id', p_request_id));
  RETURN v_result || jsonb_build_object('prospect_id', p_prospect_id, 'also_a_customer', to_jsonb(v_customers));
END;
$$;

-- The daily job (docs/phase-2/consent-and-privacy.md "Retention"):
--   - someone who never booked and had no contact for 18 months is erased, as above;
--   - a visit or hand-out never linked to anyone loses its address and notes after 24 months.
-- At most p_limit of each a day.
CREATE OR REPLACE FUNCTION public.anonymize_old_sales_records(p_now TIMESTAMPTZ DEFAULT NOW(), p_limit INT DEFAULT 200) RETURNS JSONB
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_ids UUID[];
  v_people INT;
  v_visits INT;
  v_materials INT;
  v_result JSONB;
BEGIN
  -- No merge while this runs (it takes a moment)
  LOCK TABLE public.prospects IN EXCLUSIVE MODE;
  WITH RECURSIVE contacted AS (
    -- Every record that keeps its person: a booking, or any contact in the last 18 months
    SELECT p.id FROM public.prospects p WHERE p.customer_id IS NOT NULL OR p.stage IN ('booked', 'customer') OR p.created_at >= p_now - INTERVAL '18 months'
    UNION SELECT o.prospect_id FROM public.orders o WHERE o.prospect_id IS NOT NULL
    UNION SELECT v.prospect_id FROM public.sales_visits v WHERE v.prospect_id IS NOT NULL AND v.recorded_at >= p_now - INTERVAL '18 months'
    UNION SELECT m.prospect_id FROM public.material_issues m WHERE m.prospect_id IS NOT NULL AND m.recorded_at >= p_now - INTERVAL '18 months'
    UNION SELECT c.prospect_id FROM public.consent_records c WHERE c.prospect_id IS NOT NULL AND c.created_at >= p_now - INTERVAL '18 months'
    UNION SELECT f.prospect_id FROM public.follow_ups f WHERE f.due_at >= p_now - INTERVAL '18 months' OR f.completed_at >= p_now - INTERVAL '18 months'
  ), keep AS (
    -- and the record each of those was merged into
    SELECT contacted.id FROM contacted
    UNION
    SELECT p.duplicate_of FROM public.prospects p JOIN keep ON p.id = keep.id WHERE p.merged_at IS NOT NULL AND p.duplicate_of IS NOT NULL
  )
  SELECT coalesce(array_agg(old.id), '{}') INTO v_ids FROM (
    SELECT p.id FROM public.prospects p
    WHERE p.merged_at IS NULL AND p.erased_at IS NULL AND NOT EXISTS (SELECT 1 FROM keep WHERE keep.id = p.id)
    ORDER BY p.created_at LIMIT p_limit
  ) old;
  v_people := cardinality(v_ids);
  SELECT coalesce(array_agg(DISTINCT g.id), '{}') INTO v_ids FROM unnest(v_ids) AS o(id) CROSS JOIN LATERAL unnest(public.prospect_group(o.id)) AS g(id);
  PERFORM public.erase_prospects(v_ids, false);

  UPDATE public.sales_visits SET street = NULL, unit = NULL, home_key = NULL, notes = NULL WHERE id IN (
    SELECT v.id FROM public.sales_visits v WHERE v.prospect_id IS NULL AND v.recorded_at < p_now - INTERVAL '24 months'
      AND (v.street IS NOT NULL OR v.home_key IS NOT NULL OR v.notes IS NOT NULL) ORDER BY v.recorded_at LIMIT p_limit);
  GET DIAGNOSTICS v_visits = ROW_COUNT;
  UPDATE public.material_issues SET street = NULL, unit = NULL, home_key = NULL WHERE id IN (
    SELECT m.id FROM public.material_issues m WHERE m.prospect_id IS NULL AND m.recorded_at < p_now - INTERVAL '24 months'
      AND (m.street IS NOT NULL OR m.home_key IS NOT NULL) ORDER BY m.recorded_at LIMIT p_limit);
  GET DIAGNOSTICS v_materials = ROW_COUNT;

  v_result := jsonb_build_object('people', v_people, 'visits', v_visits, 'hand_outs', v_materials);
  IF v_people + v_visits + v_materials > 0 THEN
    INSERT INTO public.admin_audit_logs (admin_id, admin_email, action, target_type, target_id, details)
      VALUES (NULL, 'daily job', 'sales.retention', 'prospects', 'retention', v_result);
  END IF;
  RETURN v_result;
END;
$$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['prospects_stay_erased()', 'prospect_group(UUID)', 'contact_match(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT)', 'customer_records_to_check(UUID)', 'customer_prospects(UUID, BOOLEAN)', 'find_person_records(TEXT, TEXT)', 'export_prospect_data(UUID, BOOLEAN)',
                           'erase_prospects(UUID[], BOOLEAN)', 'anonymize_prospect(UUID, TEXT, BOOLEAN)', 'anonymize_old_sales_records(TIMESTAMPTZ, INT)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

-- ============================================================
-- Door lists (20270102_doors)
-- ============================================================
-- One door on a walk list: a home or a business in an area, with its block number. No person's
-- details: a door is an address. Loading the same address again (same door_key: number, whole
-- street name, unit, ZIP) updates it. home_key is the looser key visits and do-not-knock use.
CREATE TABLE IF NOT EXISTS public.doors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  territory_id VARCHAR(10) NOT NULL REFERENCES public.territories(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  neighbourhood_id UUID NOT NULL REFERENCES public.neighbourhoods(id) ON DELETE RESTRICT,
  block INTEGER CHECK (block IS NULL OR (block >= 1 AND block <= 9999)),
  street VARCHAR(255) NOT NULL,
  unit VARCHAR(50),
  zip VARCHAR(5) NOT NULL,
  door_key VARCHAR(320) NOT NULL UNIQUE,
  home_key VARCHAR(200) NOT NULL,
  kind VARCHAR(10) NOT NULL DEFAULT 'home' CHECK (kind IN ('home', 'business')),
  business_name VARCHAR(160),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_doors_area_block ON public.doors (neighbourhood_id, block);
CREATE INDEX IF NOT EXISTS idx_doors_home_key ON public.doors (home_key);

-- Server only, like every Phase 2 table
ALTER TABLE public.doors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.doors FROM anon, authenticated;
GRANT ALL ON public.doors TO service_role;
