-- Hand over in person (client 2026-12-02): the driver's "I've arrived" texts only these customers.
-- Run before merging the code. Safe to run twice.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS handover_in_person BOOLEAN NOT NULL DEFAULT false;

-- ROLLBACK
-- ALTER TABLE public.orders DROP COLUMN IF EXISTS handover_in_person;
