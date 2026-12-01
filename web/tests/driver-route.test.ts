import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { applySavedOrder, moveStop, type RunStop } from '@/lib/route-run';

// ---------------------------------------------------------------------------
// Client 2026-12-01: windows first; Google's order inside each; pickups and deliveries one run
// from the plant and back; the driver may move a stop.
// ---------------------------------------------------------------------------
vi.mock('@/lib/error-reporting', () => ({ reportError: vi.fn() }));
import { getRun } from '@/lib/route-plan';

const stop = (id: string, window: RunStop['window'], zip = '75001'): RunStop => ({ id, window, zip, address: `${id} Main St, Dallas, TX ${zip}` });
const ids = (stops: Array<{ id: string }>) => stops.map((s) => s.id);

describe('ordering rules', () => {
  const stops = [stop('e1', 'evening'), stop('m1', 'morning'), stop('m2', 'morning'), stop('new', 'morning')];

  it('keeps a saved order inside windows, with new stops at the end of theirs', () => {
    expect(ids(applySavedOrder(stops, ['e1', 'm2', 'gone', 'm1']))).toEqual(['m2', 'm1', 'new', 'e1']);
  });

  it('moves a stop within its window only', () => {
    const run = [stop('m1', 'morning'), stop('m2', 'morning'), stop('e1', 'evening')];
    expect(moveStop(run, 'm2', -1)).toEqual(['m2', 'm1', 'e1']);
    expect(moveStop(run, 'm2', 1)).toEqual(['m1', 'm2', 'e1']);
    expect(moveStop(run, 'e1', -1)).toEqual(['m1', 'm2', 'e1']);
  });
});

describe('the run', () => {
  type Row = Record<string, unknown>;
  let settings: Record<string, unknown>;
  let pickups: Row[];
  let deliveries: Row[];
  const order = (id: string, window: string, zip: string, driverId: string | null = null): Row => ({
    id,
    pickup_window: window,
    delivery_window: window,
    assigned_driver_id: driverId,
    address: { street: `${id} Main St`, city: 'Dallas', zip },
  });
  const db = {
    from: (table: string) => {
      const filters: Row = {};
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => ((filters[c] = v), b),
        limit: () => b,
        maybeSingle: async () => ({ data: settings[filters.key as string] ? { value: settings[filters.key as string] } : null, error: null }),
        upsert: async (row: { key: string; value: unknown }) => ((settings[row.key] = row.value), { error: null }),
        then: (resolve: (r: unknown) => unknown) =>
          Promise.resolve({ data: table === 'orders' ? (filters.status === 'booked' ? pickups : deliveries) : [], error: null }).then(resolve),
      };
      return b;
    },
  } as never;
  const driver = { id: 'd1', isAdmin: false };
  // Google answers with the stops reversed
  const google = vi.fn<(url: string, init: { body: string }) => Promise<Response>>(async (...args) => {
    const n = JSON.parse(args[1].body).intermediates.length;
    return new Response(JSON.stringify({ routes: [{ optimizedIntermediateWaypointIndex: [...Array(n).keys()].reverse() }] }));
  });

  beforeEach(() => {
    settings = { route_plant: { address: '1 Plant Rd, Dallas, TX 75001' } };
    pickups = [order('a', 'evening', '75001'), order('b', 'morning', '75002')];
    deliveries = [order('c', 'morning', '75003', 'd1'), order('other', 'morning', '75004', 'd2')];
    google.mockClear();
    vi.stubGlobal('fetch', google);
    vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test-key');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("mixes this driver's deliveries with pickups, from the plant and back, and asks Google once", async () => {
    const run = await getRun(db, driver);
    expect(ids(run.stops)).toEqual(['c', 'b', 'a']);
    expect(run.planned).toBe(true);
    const body = JSON.parse(google.mock.calls[0][1].body);
    expect(body.origin).toEqual(body.destination);
    expect(body.optimizeWaypointOrder).toBe(true);
    await getRun(db, driver);
    expect(google).toHaveBeenCalledTimes(1); // one window had two stops; nothing changed since
  });

  it('lists by ZIP without a plant address', async () => {
    delete settings.route_plant;
    expect(await getRun(db, driver)).toMatchObject({ planned: false, plantSet: false });
    expect(google).not.toHaveBeenCalled();
  });

  it("keeps the driver's own order until they plan again", async () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
    settings[`run:${today}:d1`] = { ids: ['b', 'c', 'a'], manual: true, planned: false };
    expect(ids((await getRun(db, driver)).stops)).toEqual(['b', 'c', 'a']);
    expect(google).not.toHaveBeenCalled();
    expect((await getRun(db, driver, { replan: true })).manual).toBe(false);
    expect(google).toHaveBeenCalled();
  });
});
