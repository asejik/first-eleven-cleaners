import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_COVERAGE } from '@/lib/coverage';

// Client 2026-12-02: PICKUP from a known number books the soonest window; CHANGE moves it.
type Row = Record<string, unknown>;
let customers: Row[] = [];
let orders: Row[] = [];
const writes: Row[] = [];
const fake = {
  from: (table: string) => {
    let op = 'select';
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (v: Row) => (writes.push(v), b),
      update: (v: Row) => ((op = 'update'), writes.push(v), b),
      eq: () => b,
      in: () => b,
      neq: () => b,
      like: () => b,
      order: () => b,
      limit: () => b,
      maybeSingle: async () => ({ data: orders[0] ?? null }),
      then: (resolve: (r: unknown) => unknown) =>
        Promise.resolve({ data: op === 'update' ? [{ id: 'o1' }] : table === 'customers' ? customers : table === 'orders' ? orders : [] }).then(resolve),
    };
    return b;
  },
} as never;

let fullSlots: string[] = [];
vi.mock('@/lib/booking-windows', () => ({
  getBookingWindowSettings: async () => ({ closeMinutes: 90 }),
  windowCapacity: () => 8,
  stopsInWindow: async (_s: unknown, date: string, window: string) => (fullSlots.includes(`${date} ${window}`) ? 8 : 0),
}));
vi.mock('@/lib/coverage-settings', () => ({ getCoverage: async () => DEFAULT_COVERAGE }));
const bookRebook = vi.fn(async () => ({ ok: true, order: { id: 'new' }, plan: { address: '1 Elm St', estimate: { total: 50 } } }));
vi.mock('@/lib/rebook', () => ({ bookRebook: (...a: unknown[]) => (bookRebook as (...x: unknown[]) => unknown)(...a) }));
vi.mock('@/lib/daily-jobs', () => ({ placeScheduledHolds: vi.fn(async () => undefined) }));
vi.mock('@/lib/after-response', () => ({ runAfterResponse: vi.fn() }));
vi.mock('@/lib/staff-alerts', () => ({ alertNewBooking: vi.fn(async () => undefined) }));

import { bookByText, changeByText } from '@/lib/text-booking';

// Wednesday Dec 2 2026, 10 AM in Dallas: the morning window has closed
const now = new Date('2026-12-02T16:00:00Z');
const past = { id: 'o0', customer_id: 'c1', status: 'delivered', zone_id: 1, extended_reach_band: null };

beforeEach(() => {
  customers = [{ id: 'c1' }];
  orders = [past];
  fullSlots = [];
  writes.length = 0;
  bookRebook.mockClear();
});

describe('booking by text', () => {
  it('books a returning customer into the soonest open window', async () => {
    const r = await bookByText(fake, '+12145550100', 'SM1', now);
    expect((bookRebook.mock.calls[0] as unknown[])[4]).toMatchObject({ date: '2026-12-02', window: 'evening' });
    expect(r).toMatchObject({ orderId: 'new', customerId: 'c1' });
    expect(r?.reply).toContain('Reply CHANGE for the next window or SKIP');
    expect(r?.reply).not.toContain('CANCEL');
  });
  it('sends the link (null) to a new number', async () => {
    customers = [];
    expect(await bookByText(fake, '+12145550100', 'SM1', now)).toBeNull();
    customers = [{ id: 'c1' }];
    orders = [];
    expect(await bookByText(fake, '+12145550100', 'SM1', now)).toBeNull();
    expect(bookRebook).not.toHaveBeenCalled();
  });
  it('does not book twice', async () => {
    orders = [{ ...past, status: 'booked', pickup_date: '2026-12-03', pickup_window: 'morning' }];
    expect((await bookByText(fake, '+12145550100', 'SM2', now))?.reply).toContain('already booked');
    expect(bookRebook).not.toHaveBeenCalled();
  });
  it('CHANGE moves to the next window with room', async () => {
    orders = [{ ...past, status: 'booked', pickup_date: '2026-12-02', pickup_window: 'evening', created_at: now.toISOString(), notes: 'Booked by text' }];
    fullSlots = ['2026-12-03 morning'];
    const r = await changeByText(fake, '+12145550100', now);
    expect(writes[0]).toMatchObject({ pickup_date: '2026-12-03', pickup_window: 'evening' });
    expect(r?.reply).toContain('Moved');
  });
});
