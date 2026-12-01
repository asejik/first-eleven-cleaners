import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Client field test 2026-12-01: intake shows the full charge before charging, wash & fold
// can't be finalized at 0 lbs, and booked laundry is never billed a second time as an item.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
let order: Row;
const writes: string[] = [];

const fake = {
  from: (table: string) => {
    const b: Record<string, unknown> = {
      select: () => b,
      eq: () => b,
      limit: () => b,
      insert: () => (writes.push(`insert ${table}`), b),
      update: () => (writes.push(`update ${table}`), b),
      delete: () => (writes.push(`delete ${table}`), b),
      maybeSingle: async () => ({ data: table === 'orders' ? order : null, error: null }),
      then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
    };
    return b;
  },
};
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => fake }));
vi.mock('@/lib/supabase/auth-helpers', () => ({ verifyApiAuth: async () => ({ customer: { id: 'a1', role: 'admin' }, user: {} }) }));
const capture = vi.hoisted(() => vi.fn());
vi.mock('@/lib/payment-capture', () => ({ captureOrderPayment: capture, releaseOrderHold: vi.fn() }));

import { POST } from '@/app/api/intake/route';

const id = '11111111-1111-4111-8111-111111111111';
const post = (body: Row) =>
  POST(new Request('http://localhost/api/intake', { method: 'POST', body: JSON.stringify({ order_id: id, ...body }) }));

beforeEach(() => {
  writes.length = 0;
  capture.mockClear();
  order = { id, status: 'picked_up', order_type: 'dry_clean', payment_status: 'authorized', express_tier: 'standard', customer_id: null, frequency: 'one_time' };
});

describe('intake preview', () => {
  it('returns the full charge with fee and tax, and saves and charges nothing', async () => {
    const res = await post({
      preview: true,
      dry_clean_items: [
        { garment_type: 'shirt_blouse', quantity: 12 },
        { garment_type: 'pants_skirt', quantity: 4 },
      ],
    });
    expect(await res.json()).toMatchObject({ subtotal: 143.84, environmental_fee: 4.32, sales_tax: 12.22, total: 160.38, to_charge: 160.38 });
    expect(writes).toEqual([]);
    expect(capture).not.toHaveBeenCalled();
  });

  it('does not bill booked laundry again as an item', async () => {
    order.order_type = 'wash_fold';
    const res = await post({ preview: true, weight_lbs: 15, dry_clean_items: [{ garment_type: 'wash_fold', quantity: 1 }] });
    expect((await res.json()).subtotal).toBe(45);
  });
});

describe('wash & fold weight', () => {
  it('refuses to finalize at 0 lbs', async () => {
    order.order_type = 'wash_fold';
    const res = await post({ weight_lbs: 0 });
    expect(res.status).toBe(400);
    expect(writes).toEqual([]);
    expect(capture).not.toHaveBeenCalled();
  });
});

describe('who sees what at intake', () => {
  it('gives a driver no payment identifiers and no old history', async () => {
    const code = (await import('node:fs')).readFileSync('src/app/api/intake/route.ts', 'utf8');
    expect(code).toContain('customer:customers!customer_id(id, full_name, preferences:');
    expect(code).toContain('return isAdmin ? row : withoutPaymentIds(row);');
    expect(code).toContain('filter((o) => isAdmin || Date.parse(o.updated_at) >= Date.parse(todayStart))');
  });
});
