import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Client 2026-12-01: one flow from van to plant and back. "Handed to plant" takes the plant's
// ticket and piece count and flags a difference; the driver who finishes the check has the
// order in their van.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
let order: Row;
let role = 'driver';
const writes: Array<{ table: string; values: Row }> = [];
const fake = {
  from: (table: string) => {
    const b: Record<string, unknown> = {
      select: () => b,
      eq: () => b,
      limit: () => b,
      insert: (values: Row) => (writes.push({ table, values }), b),
      update: (values: Row) => (writes.push({ table, values }), b),
      maybeSingle: async () => ({ data: table === 'orders' ? order : null, error: null }),
      then: (resolve: (r: unknown) => unknown) =>
        Promise.resolve({
          error: null,
          data:
            table === 'orders'
              ? [{ id: 'o1' }]
              : table === 'match_ready_checks'
                ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((item) => ({ item }))
                : table === 'garment_photos'
                  ? [{ photo_type: 'return' }]
                  : [],
        }).then(resolve),
    };
    return b;
  },
};
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => fake }));
vi.mock('@/lib/supabase/auth-helpers', () => ({ verifyApiAuth: async () => ({ customer: { id: 'staff-1', full_name: 'Dee Driver', role }, user: {} }) }));
vi.mock('@/lib/after-response', () => ({ runAfterResponse: () => undefined }));

import { POST } from '@/app/api/mission-control/route';
import { countMismatch, intakePieceCount } from '@/lib/plant-handover';

const advance = (new_stage: string, extra: Row = {}) =>
  POST(new Request('http://localhost/api/mission-control', { method: 'POST', body: JSON.stringify({ action: 'advance_stage', order_id: 'o1', new_stage, ...extra }) }));
const orderWrite = () => writes.find((w) => w.table === 'orders')?.values;

beforeEach(() => {
  writes.length = 0;
  role = 'driver';
  order = { id: 'o1', order_number: 'F11-1', status: 'weighed_itemized', payment_status: 'charged', items: [{ service_type: 'dry_clean', quantity: 16 }] };
});

describe('piece counts', () => {
  it('compares counted pieces only; weighed laundry has nothing to compare', () => {
    expect(intakePieceCount([{ service_type: 'dry_clean', quantity: 12 }, { service_type: 'alteration', quantity: 1 }, { service_type: 'dry_clean', quantity: 3, quote_status: 'returned' }])).toBe(13);
    expect(intakePieceCount([{ service_type: 'wash_fold', quantity: 1 }, { service_type: 'dry_clean', quantity: 2 }])).toBeNull();
    expect(countMismatch([{ service_type: 'dry_clean', quantity: 2 }], 2)).toBe(false);
    expect(countMismatch([{ service_type: 'dry_clean', quantity: 2 }], 3)).toBe(true);
    expect(countMismatch([{ service_type: 'wash_fold', quantity: 1 }], 9)).toBe(false);
  });
});

describe('Handed to plant', () => {
  it('needs the ticket and count from staff', async () => {
    expect((await advance('in_cleaning')).status).toBe(400);
    expect((await advance('in_cleaning', { plant_ticket_number: 'T-1' })).status).toBe(400);
    expect(writes).toEqual([]);
  });

  it('saves both and flags a different count', async () => {
    expect((await advance('in_cleaning', { plant_ticket_number: ' T-1 ', plant_piece_count: 15 })).status).toBe(200);
    expect(orderWrite()).toMatchObject({ status: 'in_cleaning', plant_ticket_number: 'T-1', plant_piece_count: 15 });
    expect(JSON.stringify(writes)).toContain('[COUNT MISMATCH] Intake counted 16.');
  });

  it('lets the owner move a card without them', async () => {
    role = 'admin';
    expect((await advance('in_cleaning')).status).toBe(200);
    expect(orderWrite()).not.toHaveProperty('plant_piece_count');
  });
});

describe('Back from the plant', () => {
  it('puts the order in the van of the driver who finished the check', async () => {
    order.status = 'match_ready_check';
    expect((await advance('out_for_delivery')).status).toBe(400); // not sealed yet
    expect(writes).toEqual([]);
    expect((await advance('out_for_delivery', { sealed: true })).status).toBe(200);
    expect(JSON.stringify(writes)).toContain('Sealed in the First Eleven bag at the plant');
    expect(orderWrite()).toMatchObject({ status: 'out_for_delivery', assigned_driver_id: 'staff-1' });
  });
});
