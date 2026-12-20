-- Chargebacks written off (client 2026-12-20): "Yes, add the 'Written off' button. Keep the
-- write-off in the history and the CSV so my records still show it."
-- When a rep has left (none of their codes is active) with chargebacks not recovered, the owner
-- writes the amount off from the weekly payouts panel. The amount is what was still to recover
-- at the end of that payout week; from then on it no longer shows as "to recover". Rows are
-- never edited: the history keeps them. One per code per week. Server only (service role).
-- Run before merging the "payout write-offs" PR. Safe to run twice.

CREATE TABLE IF NOT EXISTS public.rep_write_offs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rep_code VARCHAR(20) NOT NULL REFERENCES public.reps(code) ON UPDATE CASCADE,
  week DATE NOT NULL,
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  note TEXT,
  written_off_by UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT rep_write_offs_one_per_week UNIQUE (rep_code, week)
);

ALTER TABLE public.rep_write_offs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rep_write_offs FROM anon, authenticated;
GRANT ALL ON public.rep_write_offs TO service_role;

-- ROLLBACK
-- DROP TABLE IF EXISTS public.rep_write_offs;
