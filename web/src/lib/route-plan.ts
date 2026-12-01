import type { createAdminClient } from '@/lib/supabase/admin';
import { reportError } from '@/lib/error-reporting';
import { texasDate } from '@/lib/texas-time';
import { applySavedOrder, inWindowOrder, type RunStop } from '@/lib/route-run';
import type { Json } from '@/types/database';

/**
 * Today's run for one driver: booked pickups plus the deliveries in their van. The order is
 * saved (app_settings 'run:<date>:<driver>'), so Google is asked only when stops change, and
 * a hand-made order is kept. The plant address is set in Mission Control (app_settings
 * 'route_plant'); without it, or if Google doesn't answer, stops are listed by ZIP. Server only.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const PLANT_KEY = 'route_plant';
/** Google reorders at most 25 stops in one request */
const MAX_OPTIMIZED = 25;

interface SavedRun {
  ids: string[];
  /** The driver moved a stop: keep their order */
  manual: boolean;
  /** Google planned it */
  planned: boolean;
}

export interface Run {
  stops: RunStop[];
  manual: boolean;
  planned: boolean;
  plantSet: boolean;
}

export async function getPlantAddress(supabase: AdminClient): Promise<string> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', PLANT_KEY).maybeSingle();
  if (error) throw error;
  const address = (data?.value as { address?: unknown } | null)?.address;
  return typeof address === 'string' ? address : '';
}

export async function savePlantAddress(supabase: AdminClient, address: string, by: string): Promise<void> {
  const { error } = await supabase.from('app_settings').upsert({ key: PLANT_KEY, value: { address }, updated_at: new Date().toISOString(), updated_by: by });
  if (error) throw error;
}

/** One window's stops in Google's order, starting and ending at the plant; null if it can't say. */
export async function optimizeWindow(plant: string, stops: RunStop[]): Promise<RunStop[] | null> {
  if (stops.length < 2) return stops;
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey || stops.length > MAX_OPTIMIZED) return null;
  try {
    const res = await fetch(ROUTES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': 'routes.optimizedIntermediateWaypointIndex' },
      body: JSON.stringify({
        origin: { address: plant },
        destination: { address: plant },
        intermediates: stops.map((s) => ({ address: s.address })),
        travelMode: 'DRIVE',
        optimizeWaypointOrder: true,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    const body = (await res.json().catch(() => null)) as { routes?: Array<{ optimizedIntermediateWaypointIndex?: number[] }>; error?: { message?: string } } | null;
    const order = body?.routes?.[0]?.optimizedIntermediateWaypointIndex;
    if (!res.ok || !order || order.length !== stops.length || !order.every((i) => stops[i])) {
      throw new Error(body?.error?.message || `Routes API answered ${res.status} without an order`);
    }
    return order.map((i) => stops[i]);
  } catch (err) {
    reportError('route-plan', err, { details: 'Driver route not optimized: stops are listed by ZIP code' });
    return null;
  }
}

async function planStops(plant: string, stops: RunStop[]): Promise<{ stops: RunStop[]; planned: boolean }> {
  const byZip = inWindowOrder([...stops].sort((a, b) => a.zip.localeCompare(b.zip)));
  if (!plant) return { stops: byZip, planned: false };
  const windows = (['morning', 'evening'] as const).map((w) => byZip.filter((s) => s.window === w));
  const ordered = await Promise.all(windows.map((inWindow) => optimizeWindow(plant, inWindow)));
  return { stops: windows.flatMap((inWindow, i) => ordered[i] ?? inWindow), planned: ordered.every(Boolean) };
}

async function loadStops(supabase: AdminClient, driver: { id: string; isAdmin: boolean }, today: string): Promise<RunStop[]> {
  const fields = 'id, pickup_window, delivery_window, assigned_driver_id, address:addresses(street, city, zip)';
  const [pickups, deliveries] = await Promise.all([
    supabase.from('orders').select(fields).eq('status', 'booked').eq('pickup_date', today).limit(200),
    supabase.from('orders').select(fields).eq('status', 'out_for_delivery').limit(200),
  ]);
  if (pickups.error || deliveries.error) throw pickups.error || deliveries.error;
  const toStop = (row: { id: string; address: unknown }, window: unknown): RunStop => {
    const address = (Array.isArray(row.address) ? row.address[0] : row.address) as { street?: string; city?: string; zip?: string } | null;
    return {
      id: row.id,
      window: window === 'morning' ? 'morning' : 'evening',
      address: [address?.street, address?.city, `TX ${address?.zip || ''}`].filter(Boolean).join(', '),
      zip: address?.zip || '',
    };
  };
  // Deliveries ride in a van: a driver's run has their own, the owner sees every loaded one
  const loaded = (deliveries.data || []).filter((o) => (driver.isAdmin ? o.assigned_driver_id : o.assigned_driver_id === driver.id));
  return [...(pickups.data || []).map((o) => toStop(o, o.pickup_window)), ...loaded.map((o) => toStop(o, o.delivery_window))];
}

async function save(supabase: AdminClient, key: string, run: SavedRun, by: string): Promise<void> {
  const { error } = await supabase.from('app_settings').upsert({ key, value: run as unknown as Json, updated_at: new Date().toISOString(), updated_by: by });
  if (error) reportError('route-plan', error, { details: 'Driver route order not saved' });
}

const runKey = (date: string, driverId: string) => `run:${date}:${driverId}`;

/** Today's run. `replan` drops a hand-made order and asks Google again. */
export async function getRun(supabase: AdminClient, driver: { id: string; isAdmin: boolean }, { replan = false, now = new Date() } = {}): Promise<Run> {
  const today = texasDate(now);
  const key = runKey(today, driver.id);
  const [stops, plant, saved] = await Promise.all([
    loadStops(supabase, driver, today),
    getPlantAddress(supabase),
    supabase.from('app_settings').select('value').eq('key', key).maybeSingle(),
  ]);
  const before = replan ? null : ((saved.data?.value ?? null) as unknown as SavedRun | null);
  const known = new Set(before?.ids || []);
  const hasNew = stops.some((s) => !known.has(s.id));
  // A hand-made order is kept; a planned one stays until a stop appears that it doesn't know
  if (before && (before.manual || (!hasNew && (before.planned || !plant)))) {
    return { stops: applySavedOrder(stops, before.ids), manual: before.manual, planned: before.planned, plantSet: Boolean(plant) };
  }
  const plan = await planStops(plant, stops);
  await save(supabase, key, { ids: plan.stops.map((s) => s.id), manual: false, planned: plan.planned }, driver.id);
  return { stops: plan.stops, manual: false, planned: plan.planned, plantSet: Boolean(plant) };
}

/** Saves the driver's own order. */
export async function saveManualRun(supabase: AdminClient, driver: { id: string; isAdmin: boolean }, ids: string[], now: Date = new Date()): Promise<Run> {
  const today = texasDate(now);
  const [stops, plant] = await Promise.all([loadStops(supabase, driver, today), getPlantAddress(supabase)]);
  const ordered = applySavedOrder(stops, ids);
  await save(supabase, runKey(today, driver.id), { ids: ordered.map((s) => s.id), manual: true, planned: false }, driver.id);
  return { stops: ordered, manual: true, planned: false, plantSet: Boolean(plant) };
}
