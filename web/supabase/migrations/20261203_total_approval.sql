-- DESCRIPTION: The customer's OK when intake's total is above the card hold
-- (client 2026-12-01). ADDITIVE. Run before deploying the code that uses it.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_approval VARCHAR(10)
  CONSTRAINT orders_total_approval_check CHECK (total_approval IN ('awaiting', 'approved', 'declined'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_approval_requested_at TIMESTAMPTZ;

-- ROLLBACK
-- ALTER TABLE orders DROP COLUMN IF EXISTS total_approval, DROP COLUMN IF EXISTS total_approval_requested_at;
