import { describe, it, expect } from 'vitest';
import { todayView } from '@/lib/today';
import type { Claim, Order } from '@/types';

// Client 2026-12-01: "A simple Today home: new bookings, pickups, deliveries, and anything needing action."
const now = new Date('2026-12-02T18:00:00Z'); // noon in Dallas
const o = (id: string, over: Partial<Order>): Order =>
  ({ id, status: 'booked', payment_status: 'authorized', pickup_date: '2026-12-10', delivery_date: '2026-12-12', delivery_window: 'evening', created_at: '2026-11-01T12:00:00Z', ...over }) as Order;

describe('Today home', () => {
  it("lists today's bookings, pickups and deliveries, without cancelled orders", () => {
    const view = todayView(
      [
        o('new', { created_at: '2026-12-02T07:00:00Z' }),
        o('lastNight', { created_at: '2026-12-02T05:00:00Z' }), // still Dec 1 in Dallas
        o('pick', { pickup_date: '2026-12-02' }),
        o('drop', { status: 'out_for_delivery', delivery_date: '2026-12-02' }),
        o('gone', { status: 'cancelled', pickup_date: '2026-12-02', created_at: '2026-12-02T08:00:00Z' }),
      ],
      [],
      now
    );
    expect(view.newBookings.map((x) => x.id)).toEqual(['new']);
    expect(view.pickups.map((x) => x.id)).toEqual(['pick']);
    expect(view.deliveries.map((x) => x.id)).toEqual(['drop']);
    expect(view.actions).toEqual([]);
  });

  it('flags what needs the owner', () => {
    const view = todayView(
      [
        o('pay', { status: 'weighed_itemized', payment_status: 'failed' }),
        o('card', { hold_status: 'declined' }),
        o('missed', { pickup_date: '2026-12-01' }),
        o('bag', { status: 'picked_up', hold_status: 'held', hold_expires_at: '2026-12-03T00:00:00Z' }),
        o('late', { status: 'in_cleaning', delivery_date: '2026-12-01' }),
        o('count', { status: 'in_cleaning', plant_piece_count: 2, items: [{ service_type: 'dry_clean', quantity: 3 }] as Order['items'] }),
      ],
      [{ id: 'c1', status: 'open' }, { id: 'c2', status: 'resolved' }] as unknown as Claim[],
      now
    );
    expect(view.actions.map((a) => a.reason)).toEqual([
      'Payment needed',
      'Card hold declined',
      'Pickup overdue',
      'Waiting for intake',
      'Card hold ends within 2 days',
      'Delivery late',
      'Plant count differs',
      'Open claim',
    ]);
  });
});
