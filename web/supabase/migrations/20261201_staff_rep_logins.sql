-- DESCRIPTION: Field rep logins (client 2026-12-01). ADDITIVE.
--   1. customers.role may be 'rep'
--   2. reps.login_customer_id: which login sees that code's sign-ups and payout
-- Run before deploying the code that uses it.

BEGIN;

ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_role_check;
ALTER TABLE customers ADD CONSTRAINT customers_role_check
  CHECK (role IN ('customer', 'staff', 'admin', 'driver', 'intake_staff', 'rep'));

ALTER TABLE reps ADD COLUMN IF NOT EXISTS login_customer_id UUID REFERENCES customers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_reps_login ON reps(login_customer_id) WHERE login_customer_id IS NOT NULL;

COMMIT;

-- ROLLBACK
-- BEGIN;
-- UPDATE customers SET role = 'customer' WHERE role = 'rep';
-- ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_role_check;
-- ALTER TABLE customers ADD CONSTRAINT customers_role_check
--   CHECK (role IN ('customer', 'staff', 'admin', 'driver', 'intake_staff'));
-- DROP INDEX IF EXISTS idx_reps_login;
-- ALTER TABLE reps DROP COLUMN IF EXISTS login_customer_id;
-- COMMIT;
