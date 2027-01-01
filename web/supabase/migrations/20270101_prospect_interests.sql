-- A prospect can be interested in several things (client 2027-01-01): "Interested in" becomes
-- tick boxes, with Wash & Fold added. The keys are kept in the one prospects.interest column,
-- joined by commas, so the column gets room for all of them (30 -> 120 characters).
-- Changes no existing data. Run before merging the "Field test fixes" PR. Safe to run twice.

ALTER TABLE public.prospects ALTER COLUMN interest TYPE VARCHAR(120);

-- Rollback (only while no prospect has more than one interest saved):
--   ALTER TABLE public.prospects ALTER COLUMN interest TYPE VARCHAR(30);
