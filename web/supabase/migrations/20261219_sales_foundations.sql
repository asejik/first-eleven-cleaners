-- DESCRIPTION: Phase 2, Milestone 1 foundations (docs/phase-2/data-model.md). ADDITIVE.
--   1. customers.role may be 'sales_manager'
--   2. New tables, server only (RLS on, service_role only, like referrals):
--      neighbourhoods, sales_assignments, prospects, sales_visits, sales_materials,
--      material_issues, follow_ups, consent_records (rows only ever added), contact_suppressions
--   3. orders.prospect_id: the prospect a booking came from (the booking hand-off)
-- Nothing reads or writes these until the Phase 2 code lands behind the sales switch.
-- Run before merging the code that uses it. Safe to run twice.

BEGIN;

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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  interest VARCHAR(30),
  source VARCHAR(20) NOT NULL DEFAULT 'door' CHECK (source IN ('door', 'event', 'partnership', 'referral')),
  owner_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  rep_code VARCHAR(20) REFERENCES public.reps(code) ON UPDATE CASCADE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  duplicate_of UUID REFERENCES public.prospects(id) ON DELETE SET NULL,
  merged_at TIMESTAMPTZ,
  is_test BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT prospects_contact_check CHECK (phone IS NOT NULL OR email IS NOT NULL),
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
  unit_cost NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.material_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID UNIQUE,
  material_id UUID NOT NULL REFERENCES public.sales_materials(id) ON DELETE RESTRICT,
  quantity INT NOT NULL CHECK (quantity >= 1),
  associate_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('stock_in', 'handed_out')),
  prospect_id UUID REFERENCES public.prospects(id) ON DELETE SET NULL,
  visit_id UUID REFERENCES public.sales_visits(id) ON DELETE SET NULL,
  created_by VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_material_issues_associate ON public.material_issues (associate_id, material_id);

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

COMMIT;

-- ROLLBACK (drops every Phase 2 field record: export first, see docs/phase-2/deployment.md)
-- BEGIN;
-- UPDATE public.customers SET role = 'customer' WHERE role = 'sales_manager';
-- ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_role_check;
-- ALTER TABLE public.customers ADD CONSTRAINT customers_role_check
--   CHECK (role IN ('customer', 'staff', 'admin', 'driver', 'intake_staff', 'rep'));
-- DROP INDEX IF EXISTS public.idx_orders_prospect;
-- ALTER TABLE public.orders DROP COLUMN IF EXISTS prospect_id;
-- SET LOCAL app.consent_delete = 'on';
-- DROP TABLE IF EXISTS public.contact_suppressions, public.consent_records, public.follow_ups,
--   public.material_issues, public.sales_materials, public.sales_visits, public.prospects,
--   public.sales_assignments, public.neighbourhoods;
-- DROP FUNCTION IF EXISTS public.consent_records_append_only();
-- COMMIT;
