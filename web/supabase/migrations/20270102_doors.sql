-- Door lists (client 2027-01-01, "so we never miss a door"), part 1 of 4: the doors of each area,
-- loaded by paste or CSV in the Sales Command Center > Neighbourhoods. The walk list, block
-- assignments and the Coverage view build on this table.
-- Adds one table. Changes no existing data. Run before merging the "Door lists" PR. Safe to run twice.

BEGIN;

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

COMMIT;

-- ROLLBACK (drops every loaded door: export them first if they should be kept)
-- DROP TABLE IF EXISTS public.doors;
