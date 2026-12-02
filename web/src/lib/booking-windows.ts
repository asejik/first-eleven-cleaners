import type { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';
import { DEFAULT_CLOSE_MINUTES } from '@/lib/schedule';

/**
 * Same-day booking (client 2026-12-02): a window takes bookings until some minutes before it
 * ends, and holds a number of stops (pickups and deliveries together) per driver. Both are set in
 * Mission Control (app_settings key 'booking_windows'). create_booking() counts the same stops
 * under a lock. Routine pickups count but are never refused. Server only.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

export interface BookingWindowSettings {
  stopsPerDriver: number;
  drivers: number;
  closeMinutes: number;
}

export const DEFAULT_BOOKING_WINDOWS: BookingWindowSettings = { stopsPerDriver: 8, drivers: 1, closeMinutes: DEFAULT_CLOSE_MINUTES };
const SETTINGS_KEY = 'booking_windows';

export const windowCapacity = (s: BookingWindowSettings) => s.stopsPerDriver * s.drivers;

export async function getBookingWindowSettings(supabase: AdminClient): Promise<BookingWindowSettings> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
  // A booking must not fail over a setting: use the defaults
  if (error || !data?.value) return DEFAULT_BOOKING_WINDOWS;
  return { ...DEFAULT_BOOKING_WINDOWS, ...(data.value as Partial<BookingWindowSettings>) };
}

export async function saveBookingWindowSettings(supabase: AdminClient, settings: BookingWindowSettings, by: string): Promise<void> {
  const { error } = await supabase
    .from('app_settings')
    .upsert({ key: SETTINGS_KEY, value: settings as unknown as Json, updated_at: new Date().toISOString(), updated_by: by });
  if (error) throw error;
}

/** Pickups plus deliveries already in this window. */
export async function stopsInWindow(supabase: AdminClient, date: string, window: string): Promise<number> {
  const [pickups, deliveries] = await Promise.all([
    supabase.from('orders').select('id', { count: 'exact', head: true }).eq('pickup_date', date).eq('pickup_window', window).neq('status', 'cancelled'),
    supabase.from('orders').select('id', { count: 'exact', head: true }).eq('delivery_date', date).eq('delivery_window', window).neq('status', 'cancelled'),
  ]);
  return (pickups.count ?? 0) + (deliveries.count ?? 0);
}
