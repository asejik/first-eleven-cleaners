-- Privacy tools for prospects (Phase 2 M1 slice 9; runbooks/privacy-requests.md):
--   1. prospects.erased_at: the person was erased. The row stays, without a name, contact or address.
--   2. find_person_records(), export_prospect_data(), anonymize_prospect(): a privacy request from
--      someone the field team met.
--   3. export_customer_data() and anonymize_customer() cover the customer's prospect records and
--      waitlist entries too.
--   4. anonymize_old_sales_records(): the daily job's clean-up (18 and 24 months). Not run here.
-- Changes no existing data. Server only (service role).
-- Run before merging the "Privacy tools for prospects" PR. Safe to run twice.

BEGIN;

ALTER TABLE public.prospects ADD COLUMN IF NOT EXISTS erased_at TIMESTAMPTZ;
ALTER TABLE public.prospects DROP CONSTRAINT IF EXISTS prospects_contact_check;
ALTER TABLE public.prospects ADD CONSTRAINT prospects_contact_check CHECK (phone IS NOT NULL OR email IS NOT NULL OR erased_at IS NOT NULL);
-- Finding everything about one person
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

-- The two customer functions, as they were plus the sales records and the waitlist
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

COMMIT;

-- ROLLBACK (people already erased stay erased; the column and the relaxed check must then stay too)
-- BEGIN;
-- First run the export_customer_data() and anonymize_customer() definitions from
-- 20261006_drop_conversations_and_phone_backup.sql again, then:
-- DROP TRIGGER IF EXISTS trg_prospects_stay_erased ON public.prospects;
-- DROP FUNCTION IF EXISTS public.anonymize_old_sales_records(TIMESTAMPTZ, INT);
-- DROP FUNCTION IF EXISTS public.anonymize_prospect(UUID, TEXT, BOOLEAN);
-- DROP FUNCTION IF EXISTS public.erase_prospects(UUID[], BOOLEAN);
-- DROP FUNCTION IF EXISTS public.export_prospect_data(UUID, BOOLEAN);
-- DROP FUNCTION IF EXISTS public.find_person_records(TEXT, TEXT);
-- DROP FUNCTION IF EXISTS public.customer_records_to_check(UUID);
-- DROP FUNCTION IF EXISTS public.customer_prospects(UUID, BOOLEAN);
-- DROP FUNCTION IF EXISTS public.contact_match(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);
-- DROP FUNCTION IF EXISTS public.prospect_group(UUID);
-- DROP FUNCTION IF EXISTS public.prospects_stay_erased();
-- DROP INDEX IF EXISTS public.idx_prospects_duplicate_of, public.idx_sales_visits_prospect, public.idx_material_issues_prospect, public.idx_follow_ups_prospect;
-- Only if nobody has been erased:
-- ALTER TABLE public.prospects DROP CONSTRAINT IF EXISTS prospects_contact_check;
-- ALTER TABLE public.prospects ADD CONSTRAINT prospects_contact_check CHECK (phone IS NOT NULL OR email IS NOT NULL);
-- ALTER TABLE public.prospects DROP COLUMN IF EXISTS erased_at;
-- COMMIT;
