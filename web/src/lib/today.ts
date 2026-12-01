import { texasDate } from '@/lib/texas-time';
import { isDeliveryLate } from '@/lib/order-progress';
import { countMismatch } from '@/lib/plant-handover';
import type { Claim, Order } from '@/types';

/** The owner's "Today" home (client 2026-12-01): new bookings, pickups, deliveries, anything needing action. */
export interface ActionItem {
  key: string;
  /** What is wrong, in plain words */
  reason: string;
  order?: Order;
  claim?: Claim;
}

const HOLD_WARNING_MS = 48 * 60 * 60 * 1000;
const OPEN_CLAIMS = ['resolved', 'refunded'];

export function todayView(orders: readonly Order[], claims: readonly Claim[], now: Date = new Date()) {
  const today = texasDate(now);
  const live = orders.filter((o) => o.status !== 'cancelled');
  const newBookings = live.filter((o) => o.created_at && texasDate(o.created_at) === today);
  const pickups = live.filter((o) => o.pickup_date === today);
  const deliveries = live.filter((o) => o.delivery_date === today);

  const actions: ActionItem[] = [];
  const flag = (order: Order, reason: string) => actions.push({ key: `${order.id}:${reason}`, reason, order });
  for (const o of live) {
    if (o.payment_status === 'failed') flag(o, 'Payment needed');
    if (o.total_approval === 'awaiting') flag(o, "Waiting for the customer's OK on the total");
    if (o.total_approval === 'declined') flag(o, 'Total declined: call the customer');
    if (o.status === 'booked' && o.hold_status === 'declined') flag(o, 'Card hold declined');
    if (o.status === 'booked' && o.pickup_date < today) flag(o, 'Pickup overdue');
    if (o.status === 'picked_up') flag(o, 'Waiting for intake');
    if (o.hold_status === 'held' && o.hold_expires_at && Date.parse(o.hold_expires_at) - now.getTime() <= HOLD_WARNING_MS) {
      flag(o, 'Card hold ends within 2 days');
    }
    if (isDeliveryLate(o, now)) flag(o, 'Delivery late');
    if (o.status !== 'delivered' && countMismatch(o.items, o.plant_piece_count)) flag(o, 'Plant count differs');
  }
  for (const c of claims) {
    if (!OPEN_CLAIMS.includes(c.status)) actions.push({ key: `claim:${c.id}`, reason: 'Open claim', claim: c });
  }
  return { today, newBookings, pickups, deliveries, actions };
}
