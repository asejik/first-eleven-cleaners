import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb, type FakeDb } from './helpers/fake-db';

// ---------------------------------------------------------------------------
// Phase 2 field app: the associate's day (AT-1), recording visits (AT-2), "Do not knock" (AT-5),
// saved once however often the phone re-sends (AT-9), and associates' limits (AT-12, AT-17).
// ---------------------------------------------------------------------------
let db: FakeDb;
const who: { role: string | null; id: string } = { role: 'rep', id: '' };
const sw = { open: true, mode: 'on' as 'on' | 'field_test' };

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }));
vi.mock('@/lib/supabase/auth-helpers', () => ({
  verifyApiAuth: async (roles: string[]) =>
    who.role && roles.includes(who.role)
      ? { customer: { id: who.id, role: who.role, email: 'a@example.com' } }
      : { errorResponse: new Response(JSON.stringify({ error: who.role ? 'Forbidden' : 'Unauthorized' }), { status: who.role ? 403 : 401 }) },
}));
vi.mock('@/lib/sales-access', () => ({
  salesClosedResponse: async () => (sw.open ? null : new Response(JSON.stringify({ error: 'Not found' }), { status: 404 })),
}));
vi.mock('@/lib/sales-switch', () => ({ getSalesSwitch: async () => ({ mode: sw.mode, testers: [] }) }));

const { texasDate, addDaysToDate } = await import('@/lib/texas-time');
const { visitTime } = await import('@/lib/field-visits');
const visits = await import('@/app/api/field/visits/route');
const today = await import('@/app/api/field/today/route');
const check = await import('@/app/api/field/address-check/route');

const ADA = '11111111-1111-4111-8111-111111111111';
const BO = '22222222-2222-4222-8222-222222222222';
const AREA = '44444444-4444-4444-8444-444444444444';
const date = texasDate();
const uuid = (n: number) => `9a9a9a9a-0000-4000-8000-${String(n).padStart(12, '0')}`;

const post = (route: { POST: (r: Request) => Promise<Response> }, path: string, body: unknown) =>
  route.POST(new Request(`https://x.test${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));
const visit = (over: Record<string, unknown> = {}) => ({
  client_id: uuid(1),
  street: '1234 Elm St',
  unit: null,
  zip: '75093',
  outcome: 'not_home',
  notes: null,
  recorded_at: new Date().toISOString(),
  ...over,
});
const getToday = () => today.GET(new Request('https://x.test/api/field/today'));

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
  who.role = 'rep';
  who.id = ADA;
  sw.open = true;
  sw.mode = 'on';
  db = fakeDb(
    {
      territory_zips: [{ zip: '75093', territory_id: 'P1' }],
      territories: [{ id: 'P1', name: 'Plano West' }],
      neighbourhoods: [{ id: AREA, territory_id: 'P1', name: 'Willow Bend', notes: 'Gate code at the clubhouse', active: true }],
      sales_assignments: [
        { id: 'plan-ada', associate_id: ADA, assignment_date: date, territory_id: 'P1', neighbourhood_id: AREA, rep_code: 'P1-W1-AB', target_doors: 40, target_prospects: 5, target_bookings: 1, notes: 'Start at the park' },
        { id: 'plan-bo', associate_id: BO, assignment_date: date, territory_id: 'P1', neighbourhood_id: null, rep_code: null, target_doors: 99, target_prospects: 9, target_bookings: 9, notes: 'Bo only' },
      ],
      sales_visits: [],
      prospects: [],
      contact_suppressions: [],
    },
    { sales_visits: [['client_id']], contact_suppressions: [['kind', 'value']] }
  );
});
afterEach(() => vi.unstubAllEnvs());

describe('Who can use the field app’s APIs', () => {
  it('a driver, intake staff, a customer or a signed-out visitor is refused, and nothing is saved', async () => {
    for (const role of ['driver', 'intake_staff', 'customer', null]) {
      who.role = role;
      const expected = role ? 403 : 401;
      expect((await post(visits, '/api/field/visits', visit())).status).toBe(expected);
      expect((await getToday()).status).toBe(expected);
      expect((await post(check, '/api/field/address-check', { street: '1234 Elm St', zip: '75093' })).status).toBe(expected);
    }
    expect(db.tables.sales_visits).toHaveLength(0);
  });

  it('with the switch closed, everything answers not found (AT-17)', async () => {
    sw.open = false;
    expect((await post(visits, '/api/field/visits', visit())).status).toBe(404);
    expect((await getToday()).status).toBe(404);
    expect((await post(check, '/api/field/address-check', { street: '1234 Elm St', zip: '75093' })).status).toBe(404);
    expect(db.tables.sales_visits).toHaveLength(0);
  });
});

describe('Recording a visit', () => {
  it('saves the door against the associate’s plan for the day', async () => {
    const res = await post(visits, '/api/field/visits', visit({ unit: 'Apt 4', notes: 'Has a dog' }));
    expect(res.status).toBe(200);
    expect(db.tables.sales_visits[0]).toMatchObject({
      associate_id: ADA,
      assignment_id: 'plan-ada',
      territory_id: 'P1',
      home_key: '1234|elm|4|75093',
      outcome: 'not_home',
      notes: 'Has a dog',
      is_test: false,
    });
  });

  it('marks visits made during the field test, for the cleanup', async () => {
    sw.mode = 'field_test';
    await post(visits, '/api/field/visits', visit());
    expect(db.tables.sales_visits[0].is_test).toBe(true);
  });

  it('the same visit sent again is saved once, and the phone is told it’s already saved (AT-9)', async () => {
    await post(visits, '/api/field/visits', visit());
    const again = await post(visits, '/api/field/visits', visit());
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ saved: true, already: true });
    expect(db.tables.sales_visits).toHaveLength(1);
  });

  it('another associate’s client_id is refused without saying whose it is', async () => {
    await post(visits, '/api/field/visits', visit());
    who.id = BO;
    const res = await post(visits, '/api/field/visits', visit({ outcome: 'interested' }));
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).not.toContain(ADA);
    expect(db.tables.sales_visits).toHaveLength(1);
    expect(db.tables.sales_visits[0].outcome).toBe('not_home');
  });

  it('a visit queued under another login on this phone is not saved as the signed-in associate’s', async () => {
    who.id = BO;
    const res = await post(visits, '/api/field/visits', visit({ owner_id: ADA }));
    // 401: it stays on the phone, waiting for its own associate
    expect(res.status).toBe(401);
    expect(db.tables.sales_visits).toHaveLength(0);
    expect((await post(visits, '/api/field/visits', visit({ owner_id: BO }))).status).toBe(200);
  });

  it('two copies arriving at once are saved once', async () => {
    const [a, b] = await Promise.all([post(visits, '/api/field/visits', visit()), post(visits, '/api/field/visits', visit())]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(db.tables.sales_visits).toHaveLength(1);
  });

  it('refuses an address without a house number, a bad ZIP and an unknown outcome', async () => {
    expect((await post(visits, '/api/field/visits', visit({ street: 'Elm Street' }))).status).toBe(400);
    expect((await post(visits, '/api/field/visits', visit({ zip: '7509' }))).status).toBe(400);
    expect((await post(visits, '/api/field/visits', visit({ outcome: 'maybe' }))).status).toBe(400);
    expect(db.tables.sales_visits).toHaveLength(0);
  });

  it('uses the phone’s time, unless it’s ahead of the server', () => {
    const now = new Date('2027-01-05T18:00:00Z');
    expect(visitTime('2027-01-05T17:30:00Z', now)).toBe('2027-01-05T17:30:00.000Z');
    expect(visitTime('2027-01-05T18:04:00Z', now)).toBe('2027-01-05T18:04:00.000Z');
    expect(visitTime('2027-01-06T09:00:00Z', now)).toBe(now.toISOString());
    expect(visitTime(undefined, now)).toBe(now.toISOString());
  });
});

describe('Do not knock (AT-5)', () => {
  it('puts the address on the do-not-contact list, and every associate sees “Do not knock” there', async () => {
    await post(visits, '/api/field/visits', visit({ outcome: 'do_not_knock' }));
    expect(db.tables.contact_suppressions).toEqual([expect.objectContaining({ kind: 'address', value: '1234|elm||75093', reason: 'do_not_knock', source: 'field_visit' })]);
    who.id = BO;
    const res = await post(check, '/api/field/address-check', { street: '1234  Elm Street', zip: '75093' });
    expect(await res.json()).toEqual({ doNotKnock: true });
    const next = await post(check, '/api/field/address-check', { street: '1236 Elm St', zip: '75093' });
    expect(await next.json()).toEqual({ doNotKnock: false });
  });

  it('a second “do not knock” at the same address is fine', async () => {
    await post(visits, '/api/field/visits', visit({ outcome: 'do_not_knock' }));
    const res = await post(visits, '/api/field/visits', visit({ client_id: uuid(2), outcome: 'do_not_knock' }));
    expect(res.status).toBe(200);
    expect(db.tables.contact_suppressions).toHaveLength(1);
    expect(db.tables.sales_visits).toHaveLength(2);
  });
});

describe('The associate’s day (AT-1, AT-14)', () => {
  it('shows only their own area, note, targets and progress', async () => {
    await post(visits, '/api/field/visits', visit());
    await post(visits, '/api/field/visits', visit({ client_id: uuid(2), street: '1236 Elm St', outcome: 'booked' }));
    who.id = BO;
    await post(visits, '/api/field/visits', visit({ client_id: uuid(3), street: '9 Oak Ave' }));
    db.tables.sales_visits.push({ id: 'old', client_id: uuid(4), associate_id: ADA, outcome: 'not_home', recorded_at: `${addDaysToDate(date, -1)}T18:00:00.000Z` });
    who.id = ADA;
    const body = await (await getToday()).json();
    expect(body.assignment).toMatchObject({
      territory: 'Plano West',
      neighbourhood: 'Willow Bend',
      area_notes: 'Gate code at the clubhouse',
      notes: 'Start at the park',
      targets: { doors: 40, prospects: 5, bookings: 1 },
    });
    expect(body.progress).toEqual({ doors: 2, prospects: 0, bookings: 1 });
    expect(JSON.stringify(body)).not.toContain('Bo only');
  });

  it('no plan for today still opens, with nothing planned', async () => {
    db.tables.sales_assignments = [];
    const body = await (await getToday()).json();
    expect(body.assignment).toBeNull();
    expect(body.progress).toEqual({ doors: 0, prospects: 0, bookings: 0 });
  });

  it('nothing in the request can choose whose day it is', async () => {
    const res = await today.GET(new Request(`https://x.test/api/field/today?associate_id=${BO}`));
    const body = await res.json();
    expect(body.assignment.notes).toBe('Start at the park');
  });
});
