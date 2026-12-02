import { createHash } from 'node:crypto';
import type { createAdminClient } from '@/lib/supabase/admin';
import { getAppBaseUrl } from '@/lib/constants';
import { addDaysToDate, dayOfWeek } from '@/lib/texas-time';
import { earliestPickupDate, isWindowClosed } from '@/lib/schedule';
import { getBookingWindowSettings, stopsInWindow, windowCapacity } from '@/lib/booking-windows';
import { formatLongDate, isZoneRouteDay, zoneDeliveryDate, type Coverage } from '@/lib/coverage';
import { getCoverage } from '@/lib/coverage-settings';
import { zoneForTemplate } from '@/lib/routine-store';
import { windowText } from '@/lib/routine';
import { bookRebook } from '@/lib/rebook';
import { isLateCancel } from '@/lib/late-cancel';
import { placeScheduledHolds } from '@/lib/daily-jobs';
import { alertNewBooking } from '@/lib/staff-alerts';
import { runAfterResponse } from '@/lib/after-response';

/**
 * Booking by text (client 2026-12-02): an existing customer who texts PICKUP is booked into the
 * soonest open window, from their last order (address, items, card on file); CHANGE moves it to
 * the next open window and SKIP cancels it (lib/zone5-skip.ts). CANCEL is never used: carriers
 * and our webhook treat it as STOP. Only a number whose last order was really collected is booked,
 * so a mistyped number on someone's first booking can't be used. Everyone else gets the link.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

export const TEXT_BOOKING_NOTE = 'Booked by text';
const WINDOWS = ['morning', 'evening'] as const;
type Slot = { date: string; window: (typeof WINDOWS)[number] };

export interface TextReply {
  reply: string;
  orderId: string;
  customerId: string;
}

/** The first window this zone can still take, after `after` when given. */
export async function soonestSlot(
  supabase: AdminClient,
  zone: ReturnType<typeof zoneForTemplate>,
  coverage: Coverage,
  now: Date,
  after?: { date: string; window: string }
): Promise<Slot | null> {
  const settings = await getBookingWindowSettings(supabase);
  let date = earliestPickupDate('standard', now, settings.closeMinutes);
  for (let i = 0; i < 14; i++, date = addDaysToDate(date, 1)) {
    if (dayOfWeek(date) === 0 || !isZoneRouteDay(zone, date, coverage)) continue;
    for (const window of WINDOWS) {
      if (after && (date < after.date || (date === after.date && WINDOWS.indexOf(window) <= WINDOWS.indexOf(after.window as Slot['window'])))) continue;
      if (isWindowClosed(date, window, now, settings.closeMinutes)) continue;
      if ((await stopsInWindow(supabase, date, window)) >= windowCapacity(settings)) continue;
      return { date, window };
    }
  }
  return null;
}

const when = (slot: { date: string; window: string }) => `${formatLongDate(slot.date)}, ${windowText(slot.window)}`;

/** Books a known customer's PICKUP text, or null to send the booking link instead. */
export async function bookByText(supabase: AdminClient, phoneE164: string, messageId: string, now: Date = new Date()): Promise<TextReply | null> {
  const { data: customers } = await supabase.from('customers').select('id').eq('phone', phoneE164).eq('role', 'customer').limit(10);
  const ids = (customers || []).map((c) => c.id);
  if (ids.length === 0) return null;
  const { data: orders } = await supabase
    .from('orders')
    .select('id, customer_id, status, pickup_date, pickup_window, zone_id, extended_reach_band')
    .in('customer_id', ids)
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(20);
  const upcoming = (orders || []).find((o) => o.status === 'booked');
  if (upcoming) {
    return {
      reply: `First Eleven Cleaners: You're already booked for ${when({ date: upcoming.pickup_date, window: upcoming.pickup_window })}. Track it: ${getAppBaseUrl()}/track/${upcoming.id}`,
      orderId: upcoming.id,
      customerId: upcoming.customer_id,
    };
  }
  // The last order that was really collected
  const last = (orders || [])[0];
  if (!last || last.extended_reach_band) return null;

  const coverage = await getCoverage();
  const zone = zoneForTemplate({ zone_id: last.zone_id ?? undefined, extended_reach_band: null }, coverage);
  const slot = await soonestSlot(supabase, zone, coverage, now);
  if (!slot) return null;
  const h = createHash('sha256').update(`text:${messageId}`).digest('hex');
  const booked = await bookRebook(supabase, last.id, coverage, now, {
    ...slot,
    idempotencyKey: `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`,
  });
  if (!booked.ok) return null;
  // The daily job only runs each morning: place the hold for a pickup this soon right away
  runAfterResponse(() => placeScheduledHolds(supabase), 'text booking card hold');
  return {
    reply: `First Eleven Cleaners: You're booked for ${when(slot)}, at ${booked.plan.address}. Estimate $${booked.plan.estimate.total.toFixed(2)}, held on your card. Reply CHANGE for the next window or SKIP to cancel (free for 15 minutes).`,
    orderId: booked.order.id,
    customerId: last.customer_id,
  };
}

/** CHANGE: moves the next text booking to the following open window. Null when there is none. */
export async function changeByText(supabase: AdminClient, phoneE164: string, now: Date = new Date()): Promise<TextReply | null> {
  const { data: customers } = await supabase.from('customers').select('id').eq('phone', phoneE164).limit(10);
  const ids = (customers || []).map((c) => c.id);
  if (ids.length === 0) return null;
  const { data: order } = await supabase
    .from('orders')
    .select('id, customer_id, status, pickup_date, pickup_window, zone_id, created_at, notes')
    .in('customer_id', ids)
    .eq('status', 'booked')
    .like('notes', `${TEXT_BOOKING_NOTE}%`)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!order) return null;
  const done = (reply: string) => ({ reply, orderId: order.id, customerId: order.customer_id });
  if (isLateCancel(order, now)) return done('First Eleven Cleaners: It is too close to your pickup to move it by text. Please call (682) 200-0039.');

  const coverage = await getCoverage();
  const zone = zoneForTemplate({ zone_id: order.zone_id ?? undefined, extended_reach_band: null }, coverage);
  const slot = await soonestSlot(supabase, zone, coverage, now, { date: order.pickup_date, window: order.pickup_window });
  if (!slot) return done('First Eleven Cleaners: We have no later window open by text. Please call (682) 200-0039.');
  const { data: moved } = await supabase
    .from('orders')
    .update({
      pickup_date: slot.date,
      pickup_window: slot.window,
      delivery_date: zoneDeliveryDate(zone, slot.date, 'standard', {}, coverage),
      delivery_window: slot.window,
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id)
    .eq('status', 'booked')
    .select('id');
  if (!moved?.length) return null;
  await supabase.from('order_events').insert({ order_id: order.id, status: 'booked', note: `Pickup moved by text to ${when(slot)}.`, triggered_by: 'Customer (SMS)' });
  await alertNewBooking(supabase, order.id, now);
  return done(`First Eleven Cleaners: Moved. Your pickup is now ${when(slot)}. Reply CHANGE for the next one or SKIP to cancel.`);
}
