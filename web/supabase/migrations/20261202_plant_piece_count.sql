-- DESCRIPTION: The plant's own piece count at hand-over (client 2026-12-01). ADDITIVE.
-- Run before deploying the code that uses it.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS plant_piece_count INTEGER
  CONSTRAINT orders_plant_piece_count_check CHECK (plant_piece_count >= 0);

-- ROLLBACK
-- ALTER TABLE orders DROP COLUMN IF EXISTS plant_piece_count;
