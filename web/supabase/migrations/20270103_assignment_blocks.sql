-- Block assignments (client 2027-01-01, door lists part 3 of 4): which blocks of the area an
-- associate is planned on that day. Empty means the whole area, as before.
-- Run before merging the "Block assignments" PR. Safe to run twice.
--
-- Rollback:
--   ALTER TABLE public.sales_assignments DROP COLUMN IF EXISTS blocks;

BEGIN;

ALTER TABLE public.sales_assignments ADD COLUMN IF NOT EXISTS blocks INTEGER[] NOT NULL DEFAULT '{}';

COMMIT;
