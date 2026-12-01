import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Client field test 2026-12-01: intake shows the full charge before charging, wash & fold
// can't be finalized at 0 lbs, and booked laundry is never billed a second time as an item.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
let order: Row;
const writes: string[] = [];
let threshold: Row | null = null;

const fake = {
  from: (table: string) => {
    const b: Record<string, unknown> = {
      select: () => b,
      eq: () => b,
      neq: () => b,
      in: () => b,
      limit: () => b,
      insert: () => (writes.push(`insert ${table}`), b),
      update: () => (writes.push(`update ${table}`), b),
      delete: () => (writes.push(`delete ${table}`), b),
      maybeSingle: async () => ({ data: table === 'orders' ? order : table === 'app_settings' && threshold ? { value: threshold } : null, error: null }),
      then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: writes.includes('update orders') ? [{ id: 'o1' }] : [], error: null }).then(resolve),
    };
    return b;
  },
};
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => fake }));
vi.mock('@/lib/supabase/auth-helpers', () => ({ verifyApiAuth: async () => ({ customer: { id: 'a1', role: 'admin' }, user: {} }) }));
const capture = vi.hoisted(() => vi.fn());
const dispatch = vi.hoisted(() => vi.fn<(payload: unknown) => Promise<{ success: boolean }>>(async () => ({ success: true })));
vi.mock('@/lib/messaging', () => ({ messagingService: { dispatchStageNotification: dispatch } }));
vi.mock('@/lib/after-response', () => ({ runAfterResponse: () => undefined }));
vi.mock('@/lib/audit-log', () => ({ recordAdminAction: vi.fn() }));
vi.mock('@/lib/payment-capture', () => ({ captureOrderPayment: capture, releaseOrderHold: vi.fn() }));

import { POST } from '@/app/api/intake/route';

const id = '11111111-1111-4111-8111-111111111111';
const post = (body: Row) =>
  POST(new Request('http://localhost/api/intake', { method: 'POST', body: JSON.stringify({ order_id: id, ...body }) }));

beforeEach(() => {
  writes.length = 0;
  capture.mockClear();
  dispatch.mockClear();
  threshold = null;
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

// Client 2026-12-01: well above the estimate needs a note or photo, and the customer first.
describe('over the estimate', () => {
  const items = [{ garment_type: 'shirt_blouse', quantity: 20 }];

  beforeEach(() => {
    order.total = 100;
    order.hold_amount = 1000; // over the estimate, still within the hold
    threshold = { percent: 15 };
  });

  it('flags it in the preview', async () => {
    const body = await (await post({ preview: true, dry_clean_items: items })).json();
    expect(body).toMatchObject({ estimate: 100, over_estimate: true });
  });

  it('refuses to finalize without a note or photo, saving and charging nothing', async () => {
    expect((await post({ dry_clean_items: items })).status).toBe(400);
    expect(writes).toEqual([]);
    expect(capture).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('charges nothing when the customer cannot be told', async () => {
    dispatch.mockResolvedValueOnce({ success: false });
    expect((await post({ dry_clean_items: items, intake_notes: 'More shirts than booked' })).status).toBe(502);
    expect(writes).toEqual([]);
    expect(capture).not.toHaveBeenCalled();
  });

  it('texts the customer before the charge', async () => {
    capture.mockResolvedValue({ paymentStatus: 'charged', paymentId: 'p1', amountDue: 0, note: 'ok' });
    await post({ dry_clean_items: items, intake_notes: 'More shirts than booked' });
    expect(dispatch.mock.invocationCallOrder[0]).toBeLessThan(capture.mock.invocationCallOrder[0]);
    expect(JSON.stringify(dispatch.mock.calls[0])).toContain('More shirts than booked');
  });

  it("uses the client's 10% or $10 until the owner saves something else", async () => {
    threshold = null;
    expect((await (await post({ preview: true, dry_clean_items: items })).json()).over_estimate).toBe(true);
    threshold = { percent: null, dollars: null };
    expect((await (await post({ preview: true, dry_clean_items: items })).json()).over_estimate).toBe(false);
  });
});

describe('threshold rule', () => {
  it('allows whichever is more, and trips only strictly above it', async () => {
    const { isOverEstimate } = await import('@/lib/intake-threshold');
    const client = { percent: 10, dollars: 10 };
    expect(isOverEstimate(50, 60, client)).toBe(false); // $10 is more than 10%
    expect(isOverEstimate(50, 60.01, client)).toBe(true);
    expect(isOverEstimate(200, 220, client)).toBe(false); // 10% is more than $10
    expect(isOverEstimate(200, 220.01, client)).toBe(true);
    expect(isOverEstimate(100, 115.01, { percent: 15, dollars: null })).toBe(true);
    expect(isOverEstimate(100, 500, { percent: null, dollars: null })).toBe(false);
    expect(isOverEstimate(100, 90, { percent: 0, dollars: 0 })).toBe(false);
  });
});

describe('item list', () => {
  it('shows most-used items first, keeps counted ones, and searches everything', async () => {
    const { visibleItemKeys, MOST_USED_ITEMS } = await import('@/lib/intake-items');
    const first = visibleItemKeys({ napkin: 2 }, '', false);
    expect(first.keys).toEqual([...MOST_USED_ITEMS, 'napkin']);
    expect(first.hidden).toBeGreaterThan(0);
    expect(visibleItemKeys({}, 'gown', false).keys).toEqual(['evening_gown']);
    expect(visibleItemKeys({}, '', true).hidden).toBe(0);
  });
});

describe('above the card hold', () => {
  const items = [{ garment_type: 'shirt_blouse', quantity: 20 }];
  beforeEach(() => {
    order.total = 100;
    order.hold_amount = 120;
  });

  it('needs a note or photo', async () => {
    expect((await post({ dry_clean_items: items })).status).toBe(400);
    expect(writes).toEqual([]);
  });

  it('saves the order, asks the customer and charges nothing', async () => {
    const res = await post({ dry_clean_items: items, intake_notes: 'More shirts' });
    expect(await res.json()).toMatchObject({ awaiting_approval: true, payment_status: 'authorized' });
    expect(capture).not.toHaveBeenCalled();
    expect(writes).toContain('update orders');
    expect(dispatch).not.toHaveBeenCalled(); // the approval request goes after the response, not the "charging now" text
  });
});
