-- Chargebacks written off (client 2026-12-20): "Yes, add the 'Written off' button. Keep the
-- write-off in the history and the CSV so my records still show it."
-- When a rep has left (none of their codes is active) with chargebacks not recovered, the owner
-- writes the amount off from the weekly payouts panel. It's what the code still owes now,
-- recorded in the current payout week (never a week already paid); from then on it no longer
-- shows as "to recover". Rows are never edited: the history keeps them. One per code per week.
-- Server only (service role).
-- Chargebacks follow the person (client 2026-12-20): one login's codes share the carry-over,
-- from the week they were linked (reps.login_linked_at), so linking never changes a paid week.
-- Codes already linked count from today.
-- Run before merging the "payout write-offs" PR. Safe to run twice.

ALTER TABLE public.reps ADD COLUMN IF NOT EXISTS login_linked_at TIMESTAMPTZ;
UPDATE public.reps SET login_linked_at = NOW() WHERE login_customer_id IS NOT NULL AND login_linked_at IS NULL;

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
-- ALTER TABLE public.reps DROP COLUMN IF EXISTS login_linked_at;
