-- Merging duplicate prospects (Phase 2 M1 slice 7, AT-4, AT-16):
--   1. prospects.merged_by: the manager who merged a record into another. Empty on the rows the
--      field app merges by itself (an associate registering their own prospect again).
--   2. merge_prospects(): one transaction, so a merge happens completely or not at all.
-- Changes no existing data. Server only (service role).
-- Run before merging the "Merge duplicates and CSV export" PR. Safe to run twice.

BEGIN;

ALTER TABLE public.prospects ADD COLUMN IF NOT EXISTS merged_by UUID REFERENCES public.customers(id) ON DELETE SET NULL;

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

COMMIT;

-- ROLLBACK (records already merged stay merged; who merged them is lost, but stays in the audit log)
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.merge_prospects(UUID, UUID, UUID, TEXT, TEXT, TEXT);
-- ALTER TABLE public.prospects DROP COLUMN IF EXISTS merged_by;
-- COMMIT;
