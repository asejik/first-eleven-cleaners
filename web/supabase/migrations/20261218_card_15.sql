-- The $15 card (client 2026-12-18), one migration for the whole change so it is run once:
--   intro_discount: any rep code gives a new customer $15 off the first order (first PR);
--   referrals.source: the customer who shared the card gets $15 of credit once that order is
--     delivered and paid (second PR);
--   referral_reversed and charged_back_at: a full refund or a lost chargeback takes the credit
--     and the commission back (third PR). The later PRs' columns are unused until they land.
-- Run before merging the first PR. Safe to run twice.

-- The neighbour's $15 from a rep code, kept by intake like referral_discount
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS intro_discount NUMERIC(10, 2) NOT NULL DEFAULT 0;

-- Where a referral came from: a friend's own code, or "Who gave you this card?"
ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'code';
ALTER TABLE public.referrals DROP CONSTRAINT IF EXISTS referrals_source_check;
ALTER TABLE public.referrals ADD CONSTRAINT referrals_source_check CHECK (source IN ('code', 'card'));

-- A reward taken back after a full refund or a lost chargeback (once per referral)
ALTER TABLE public.customer_credits DROP CONSTRAINT IF EXISTS customer_credits_reason_check;
ALTER TABLE public.customer_credits ADD CONSTRAINT customer_credits_reason_check
  CHECK (reason IN ('referral_reward', 'make_it_right', 'used', 'adjustment', 'referral_reversed'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_credits_one_reversal ON public.customer_credits(referral_id) WHERE reason = 'referral_reversed';

-- A lost chargeback on a verified first order: the commission comes off in that week
ALTER TABLE public.rep_conversions ADD COLUMN IF NOT EXISTS charged_back_at TIMESTAMPTZ;

-- ROLLBACK
-- ALTER TABLE public.rep_conversions DROP COLUMN IF EXISTS charged_back_at;
-- DROP INDEX IF EXISTS public.idx_customer_credits_one_reversal;
-- DELETE FROM public.customer_credits WHERE reason = 'referral_reversed';
-- ALTER TABLE public.customer_credits DROP CONSTRAINT IF EXISTS customer_credits_reason_check;
-- ALTER TABLE public.customer_credits ADD CONSTRAINT customer_credits_reason_check
--   CHECK (reason IN ('referral_reward', 'make_it_right', 'used', 'adjustment'));
-- ALTER TABLE public.referrals DROP CONSTRAINT IF EXISTS referrals_source_check;
-- ALTER TABLE public.referrals DROP COLUMN IF EXISTS source;
-- ALTER TABLE public.orders DROP COLUMN IF EXISTS intro_discount;
