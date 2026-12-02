import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Client 2026-12-01: "A text to me right away, and a morning text to the driver and me with
// the day's stops."
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
let settings: Row | null;
let failOrders = false;
const stop = (n: string, window: string, zip: string): Row => ({
  order_number: n,
  pickup_window: window,
  delivery_window: window,
  pickup_date: '2026-12-02',
  total: 160.38,
  customer: { full_name: `Customer ${n}` },
  address: { street: `${n} Main St`, unit: null, zip },
});
let pickups: Row[] = [];
const fake = {
  from: (table: string) => {
    let isPickup = false;
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string) => ((isPickup = isPickup || c === 'pickup_date'), b),
      in: () => b,
      limit: () => b,
      gte: () => b,
      neq: () => b,
      maybeSingle: async () =>
        table === 'app_settings'
          ? { data: settings ? { value: settings } : null, error: null }
          : { data: failOrders ? null : stop('F1', 'morning', '75205'), error: failOrders ? new Error('down') : null },
      then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: isPickup ? pickups : [], error: null }).then(resolve),
    };
    return b;
  },
};
const sendSms = vi.hoisted(() => vi.fn<(to: string, body: string) => Promise<{ channel: 'sms'; ok: boolean }>>(async () => ({ channel: 'sms', ok: true })));
vi.mock('@/lib/messaging/contact', () => ({ sendSms }));
vi.mock('@/lib/error-reporting', () => ({ reportError: vi.fn(), apiError: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => fake }));

import { alertNewBooking, sendMorningStops } from '@/lib/staff-alerts';
import { GET as morningGET } from '@/app/api/cron/morning-stops/route';

const db = fake as never;
const noon = new Date('2026-12-02T18:00:00Z');
beforeEach(() => {
  sendSms.mockClear();
  failOrders = false;
  settings = { ownerPhone: '+12145550100', driverPhone: '+12145550101' };
  pickups = [stop('F3', 'evening', '75001'), stop('F2', 'morning', '75230'), stop('F1', 'morning', '75205')];
});

describe('booking alert', () => {
  it('texts the owner only for a later day', async () => {
    await alertNewBooking(db, 'o1', new Date('2026-12-01T18:00:00Z'));
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(sendSms.mock.calls[0][0]).toBe('+12145550100');
    expect(sendSms.mock.calls[0][1]).toContain('New pickup booked: Customer F1, Wed, Dec 2 AM, F1 Main St 75205. Est. $160.38');
  });

  it('texts the driver too for a pickup today, after the morning text', async () => {
    await alertNewBooking(db, 'o1', new Date('2026-12-02T18:00:00Z'));
    expect(sendSms).toHaveBeenCalledTimes(2);
  });

  it('does nothing without a number, and never throws', async () => {
    settings = null;
    await alertNewBooking(db, 'o1', noon);
    expect(sendSms).not.toHaveBeenCalled();
    settings = { ownerPhone: '+12145550100' };
    failOrders = true;
    await expect(alertNewBooking(db, 'o1', noon)).resolves.toBeUndefined();
  });
});

describe('quiet hours', () => {
  it('holds booking texts from 9 PM to 6 AM Dallas', async () => {
    for (const at of ['2026-12-02T03:00:00Z', '2026-12-02T11:59:00Z']) await alertNewBooking(db, 'o1', new Date(at)); // 9:00 PM, 5:59 AM
    expect(sendSms).not.toHaveBeenCalled();
    for (const at of ['2026-12-02T12:00:00Z', '2026-12-03T02:59:00Z']) await alertNewBooking(db, 'o1', new Date(at)); // 6:00 AM, 8:59 PM
    expect(sendSms).toHaveBeenCalledTimes(3); // the 8:59 PM one is for today: driver too
  });
});

describe('morning stops', () => {
  const now = new Date('2026-12-02T12:00:00Z');

  it("sends both the day's stops, morning first then by ZIP", async () => {
    expect(await sendMorningStops(db, now)).toEqual({ sent: 2, pickups: 3, deliveries: 0 });
    const body = sendSms.mock.calls[0][1];
    expect(body).toContain('Pickups (3):\nAM Customer F1');
    expect(body.indexOf('F2 Main')).toBeLessThan(body.indexOf('F3 Main'));
    expect(body).toContain('Deliveries: none');
  });

  it('texts a shared number once', async () => {
    settings = { ownerPhone: '+12145550100', driverPhone: '+12145550100' };
    expect((await sendMorningStops(db, now)).sent).toBe(1);
  });

  it('the cron refuses a call without the secret', async () => {
    process.env.CRON_SECRET = 'a-long-enough-cron-secret';
    expect((await morningGET(new Request('http://localhost/api/cron/morning-stops'))).status).toBe(401);
    expect(sendSms).not.toHaveBeenCalled();
  });
});
