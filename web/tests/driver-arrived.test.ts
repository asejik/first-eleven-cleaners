import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Client 2026-12-01: "I've arrived" texts the customer once per stop, and a pickup can have
// more than one photo.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
let order: Row;
const writes: Array<{ table: string; values: unknown }> = [];
const fake = {
  from: (table: string) => {
    const b: Record<string, unknown> = {
      select: () => b,
      eq: () => b,
      insert: (values: unknown) => (writes.push({ table, values }), b),
      update: (values: unknown) => (writes.push({ table, values }), b),
      maybeSingle: async () => ({ data: order, error: null }),
      then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: [{ id: 'o1' }], error: null }).then(resolve),
    };
    return b;
  },
};
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => fake }));
vi.mock('@/lib/supabase/auth-helpers', () => ({ verifyApiAuth: async () => ({ customer: { id: 'd1', full_name: 'Dee Driver', role: 'driver' }, user: {} }) }));
vi.mock('@/lib/storage', () => ({ resolveAndUploadPhotoUrl: async (u: string) => (u === 'bad' ? null : u), withSignedPhotoUrls: async (x: unknown) => x }));
const dispatch = vi.hoisted(() => vi.fn(async (payload: unknown) => payload));
vi.mock('@/lib/messaging', () => ({ messagingService: { dispatchStageNotification: dispatch } }));
vi.mock('@/lib/after-response', () => ({ runAfterResponse: (task: () => unknown) => void task() }));

import { POST } from '@/app/api/driver/route';

const id = '11111111-1111-4111-8111-111111111111';
const act = (body: Row) => POST(new Request('http://localhost/api/driver', { method: 'POST', body: JSON.stringify({ order_id: id, ...body }) }));

beforeEach(() => {
  writes.length = 0;
  dispatch.mockClear();
  order = { id, order_number: 'F11-1', status: 'booked', events: [], photos: [], handover_in_person: true, customer: { full_name: 'Ada', phone: '+12145550100' } };
});

describe("I've arrived", () => {
  it('logs it and texts the customer', async () => {
    expect((await act({ action: 'arrived' })).status).toBe(200);
    expect(writes).toContainEqual(expect.objectContaining({ table: 'order_events', values: expect.objectContaining({ status: 'booked', note: 'Driver arrived for the pickup.' }) }));
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ customMessage: expect.stringContaining('arrived to pick up your order #F11-1') }));
    expect(writes.some((w) => w.table === 'orders')).toBe(false);
  });

  it('records the time without a text unless the customer hands over in person', async () => {
    order.handover_in_person = false;
    expect(await (await act({ action: 'arrived' })).json()).toMatchObject({ texted: false });
    expect(writes).toContainEqual(expect.objectContaining({ table: 'order_events' }));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('texts only once per stop', async () => {
    order.events = [{ status: 'booked', note: 'Driver arrived for the pickup.' }];
    expect((await act({ action: 'arrived' })).status).toBe(409);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('needs the order in this driver\'s van for a delivery, and a live stop', async () => {
    order = { ...order, status: 'out_for_delivery', assigned_driver_id: 'someone-else' };
    expect((await act({ action: 'arrived' })).status).toBe(403);
    order = { ...order, status: 'in_cleaning' };
    expect((await act({ action: 'arrived' })).status).toBe(409);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('pickup photos', () => {
  const photoRows = () => writes.find((w) => w.table === 'garment_photos')?.values as Row[];

  it('saves every photo', async () => {
    expect((await act({ action: 'pickup_complete', photo_url: 'a', extra_photo_urls: ['b', 'c'] })).status).toBe(200);
    expect(photoRows().map((p) => p.photo_url)).toEqual(['a', 'b', 'c']);
  });

  it('changes nothing when one fails to save, or there are too many', async () => {
    expect((await act({ action: 'pickup_complete', photo_url: 'a', extra_photo_urls: ['bad'] })).status).toBe(502);
    expect((await act({ action: 'pickup_complete', photo_url: 'a', extra_photo_urls: ['1', '2', '3', '4', '5', '6'] })).status).toBe(400);
    expect(writes).toEqual([]);
  });
});
