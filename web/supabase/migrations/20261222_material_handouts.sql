-- Starter bags and materials (Phase 2 M1 slice 5, AT-6): what the tables from
-- 20261219_sales_foundations still need for hand-outs from the phone.
--   1. material_issues: the address for a hand-out linked to no prospect or visit, the territory,
--      the time on the phone (a hand-out made with no signal arrives later), the field-test mark,
--      and 'returned' (a manager takes stock back, or corrects a count).
--   2. sales_materials: a cost can be "not set" (NULL) instead of $0.
--   3. The first item, "Starter bag". Its id is fixed: the "Handed out a starter bag" tick on
--      Record a visit uses it, so the item can be renamed. The same id is in lib/sales-materials.ts.
--   4. material_stock: what each associate was given, handed out and gave back, per item.
-- Server only (service role). Run before merging the "Starter bags and Materials" PR.
-- Safe to run twice.

BEGIN;

ALTER TABLE public.material_issues
  ADD COLUMN IF NOT EXISTS street VARCHAR(255),
  ADD COLUMN IF NOT EXISTS unit VARCHAR(50),
  ADD COLUMN IF NOT EXISTS zip VARCHAR(5),
  ADD COLUMN IF NOT EXISTS home_key VARCHAR(200),
  ADD COLUMN IF NOT EXISTS territory_id VARCHAR(10) REFERENCES public.territories(id) ON UPDATE CASCADE ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.material_issues DROP CONSTRAINT IF EXISTS material_issues_kind_check;
ALTER TABLE public.material_issues ADD CONSTRAINT material_issues_kind_check
  CHECK (kind IN ('stock_in', 'handed_out', 'returned'));

CREATE INDEX IF NOT EXISTS idx_material_issues_recorded ON public.material_issues (recorded_at) WHERE kind = 'handed_out';

ALTER TABLE public.sales_materials ALTER COLUMN unit_cost DROP NOT NULL;
ALTER TABLE public.sales_materials ALTER COLUMN unit_cost DROP DEFAULT;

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

COMMIT;

-- ROLLBACK (export material_issues first: addresses, times and returns are lost)
-- BEGIN;
-- DROP VIEW IF EXISTS public.material_stock;
-- DELETE FROM public.material_issues WHERE kind = 'returned';
-- ALTER TABLE public.material_issues DROP CONSTRAINT IF EXISTS material_issues_kind_check;
-- ALTER TABLE public.material_issues ADD CONSTRAINT material_issues_kind_check CHECK (kind IN ('stock_in', 'handed_out'));
-- DROP INDEX IF EXISTS public.idx_material_issues_recorded;
-- ALTER TABLE public.material_issues DROP COLUMN IF EXISTS street, DROP COLUMN IF EXISTS unit, DROP COLUMN IF EXISTS zip,
--   DROP COLUMN IF EXISTS home_key, DROP COLUMN IF EXISTS territory_id, DROP COLUMN IF EXISTS is_test, DROP COLUMN IF EXISTS recorded_at;
-- UPDATE public.sales_materials SET unit_cost = 0 WHERE unit_cost IS NULL;
-- ALTER TABLE public.sales_materials ALTER COLUMN unit_cost SET DEFAULT 0;
-- ALTER TABLE public.sales_materials ALTER COLUMN unit_cost SET NOT NULL;
-- COMMIT;
