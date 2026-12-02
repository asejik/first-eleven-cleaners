import { createAdminClient } from '@/lib/supabase/admin';
import { sendSms } from '@/lib/messaging/contact';
import { reportError } from '@/lib/error-reporting';
import { addDaysToDate, texasDate, texasDateTime, texasDayStartUtc } from '@/lib/texas-time';
import { formatDeliveryDate } from '@/lib/order-progress';
import { toE164 } from '@/lib/phone';
import type { Json } from '@/types/database';

/**
 * Texts to the owner and driver (client 2026-12-01): the owner hears of every booking at once,
 * and both get the day's stops each morning (/api/cron/morning-stops). Numbers are set in
 * Mission Control (app_settings key 'staff_alerts'); a blank number gets nothing. Server only.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

export interface StaffAlertSettings {
  ownerPhone: string;
  driverPhone: string;
}

const SETTINGS_KEY = 'staff_alerts';
/** No booking texts from 9 PM to 6 AM Dallas (client 2026-12-01): the morning text lists them */
const QUIET_FROM_HOUR = 21;
const QUIET_UNTIL_HOUR = 6;
export function isQuietHour(now: Date): boolean {
  const hour = Math.floor(texasDateTime(now).minutes / 60);
  return hour >= QUIET_FROM_HOUR || hour < QUIET_UNTIL_HOUR;
}

/** Stops listed per section before "+N more", to keep the text readable */
const MAX_LISTED = 15;
const DELIVERY_STATUSES = ['picked_up', 'weighed_itemized', 'in_cleaning', 'match_ready_check', 'out_for_delivery'] as const;

export async function getStaffAlertSettings(supabase: AdminClient): Promise<StaffAlertSettings> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
  if (error) throw error;
  const value = (data?.value || {}) as Partial<StaffAlertSettings>;
  return { ownerPhone: toE164(value.ownerPhone) || '', driverPhone: toE164(value.driverPhone) || '' };
}

export async function saveStaffAlertSettings(supabase: AdminClient, settings: StaffAlertSettings, by: string): Promise<void> {
  const { error } = await supabase
    .from('app_settings')
    .upsert({ key: SETTINGS_KEY, value: settings as unknown as Json, updated_at: new Date().toISOString(), updated_by: by });
  if (error) throw error;
}

interface Stop {
  order_number: string;
  window: string;
  name: string;
  street: string;
  zip: string;
}

const STOP_FIELDS = 'order_number, pickup_window, delivery_window, customer:customers!customer_id(full_name), address:addresses(street, unit, zip)';

function toStop(row: Record<string, unknown>, window: unknown): Stop {
  const one = <T,>(v: unknown) => (Array.isArray(v) ? v[0] : v) as T | null;
  const customer = one<{ full_name?: string }>(row.customer);
  const address = one<{ street?: string; unit?: string | null; zip?: string }>(row.address);
  return {
    order_number: String(row.order_number || ''),
    window: window === 'morning' ? 'AM' : 'PM',
    name: customer?.full_name || 'Customer',
    street: [address?.street, address?.unit].filter(Boolean).join(' '),
    zip: address?.zip || '',
  };
}

/** Morning window first, then evening; each in ZIP order. */
const inRunOrder = (a: Stop, b: Stop) => a.window.localeCompare(b.window) || a.zip.localeCompare(b.zip);
const stopLine = (s: Stop) => `${s.window} ${s.name}, ${s.street} ${s.zip}`;

function section(title: string, stops: Stop[]): string {
  if (stops.length === 0) return `${title}: none`;
  const lines = [...stops].sort(inRunOrder).slice(0, MAX_LISTED).map(stopLine);
  if (stops.length > MAX_LISTED) lines.push(`+${stops.length - MAX_LISTED} more on the driver screen`);
  return `${title} (${stops.length}):\n${lines.join('\n')}`;
}

export function morningStopsText(date: string, pickups: Stop[], deliveries: Stop[], overnight: Stop[] = []): string {
  const booked = overnight.length ? `\n${section('Booked overnight', overnight)}` : '';
  return `First Eleven stops, ${formatDeliveryDate(date)}\n${section('Pickups', pickups)}\n${section('Deliveries', deliveries)}${booked}`;
}

async function textStaff(numbers: string[], body: string, source: string): Promise<number> {
  let sent = 0;
  for (const to of [...new Set(numbers.filter(Boolean))]) {
    const result = await sendSms(to, body);
    if (result.ok) sent += 1;
    else reportError(source, result.error || 'Text not sent', { details: 'A staff alert text failed' });
  }
  return sent;
}

/** One text to the owner, any hour. Never throws. */
export async function textOwner(supabase: AdminClient, body: string): Promise<void> {
  try {
    const { ownerPhone } = await getStaffAlertSettings(supabase);
    if (ownerPhone) await textStaff([ownerPhone], body, 'staff-alerts/owner');
  } catch (err) {
    reportError('staff-alerts/owner', err, { details: 'Owner text not sent' });
  }
}

/** The owner's text for a new booking (the driver too when it's for today). Never throws: a booking must not fail over an alert. */
export async function alertNewBooking(supabase: AdminClient, orderId: string, now: Date = new Date()): Promise<void> {
  if (isQuietHour(now)) return;
  try {
    const { ownerPhone, driverPhone } = await getStaffAlertSettings(supabase);
    if (!ownerPhone && !driverPhone) return;
    const { data, error } = await supabase.from('orders').select(`${STOP_FIELDS}, pickup_date, total`).eq('id', orderId).maybeSingle();
    if (error || !data) throw error || new Error('Order not found');
    const stop = toStop(data, data.pickup_window);
    // A same-day pickup booked after the 6:30 morning text: the driver needs to know now
    const today = texasDateTime(now);
    const driverToo = data.pickup_date === today.date && today.minutes >= 6 * 60 + 30;
    await textStaff(
      [ownerPhone, driverToo ? driverPhone : ''],
      `New pickup booked: ${stop.name}, ${formatDeliveryDate(data.pickup_date)} ${stop.window}, ${stop.street} ${stop.zip}. Est. $${Number(data.total || 0).toFixed(2)} (#${stop.order_number}).`,
      'staff-alerts/booking'
    );
  } catch (err) {
    reportError('staff-alerts/booking', err, { details: `Order ${orderId}: owner not told of the booking` });
  }
}

/** The day's stops, texted to the owner and the driver. */
export async function sendMorningStops(supabase: AdminClient, now: Date = new Date()): Promise<{ sent: number; pickups: number; deliveries: number }> {
  const settings = await getStaffAlertSettings(supabase);
  const numbers = [settings.ownerPhone, settings.driverPhone].filter(Boolean);
  if (numbers.length === 0) return { sent: 0, pickups: 0, deliveries: 0 };
  const today = texasDate(now);
  // Bookings made in the quiet hours, from 9 PM last night
  const quietStart = new Date(Date.parse(texasDayStartUtc(addDaysToDate(today, -1))) + QUIET_FROM_HOUR * 3_600_000).toISOString();
  const [pickupRes, deliveryRes, overnightRes] = await Promise.all([
    supabase.from('orders').select(STOP_FIELDS).eq('status', 'booked').eq('pickup_date', today).limit(200),
    supabase.from('orders').select(STOP_FIELDS).in('status', [...DELIVERY_STATUSES]).eq('delivery_date', today).limit(200),
    supabase.from('orders').select(STOP_FIELDS).gte('created_at', quietStart).neq('status', 'cancelled').limit(200),
  ]);
  if (pickupRes.error || deliveryRes.error || overnightRes.error) throw pickupRes.error || deliveryRes.error || overnightRes.error;
  const pickups = (pickupRes.data || []).map((r) => toStop(r, r.pickup_window));
  const deliveries = (deliveryRes.data || []).map((r) => toStop(r, r.delivery_window));
  const overnight = (overnightRes.data || []).map((r) => toStop(r, r.pickup_window));
  const sent = await textStaff(numbers, morningStopsText(today, pickups, deliveries, overnight), 'staff-alerts/morning');
  return { sent, pickups: pickups.length, deliveries: deliveries.length };
}
