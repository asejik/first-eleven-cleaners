import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb, type FakeDb } from './helpers/fake-db';

// ---------------------------------------------------------------------------
// Phase 2, Milestone 1: neighbourhoods and the daily plan (AT-14), the team's visits (AT-2), and
// the access rules for sales manager routes (AT-12, AT-13, AT-16, AT-17).
// ---------------------------------------------------------------------------
let db: FakeDb;
const audit = vi.fn();
const who: { role: string; id: string } = { role: 'sales_manager', id: 'mgr-1' };
const sw = { open: true };

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }));
vi.mock('@/lib/supabase/auth-helpers', () => ({
  verifyApiAuth: async (roles: string[]) =>
    roles.includes(who.role) || (who.role === 'admin' && roles.includes('sales_manager'))
      ? { customer: { id: who.id, role: who.role, email: `${who.id}@example.com` } }
      : { errorResponse: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) },
}));
vi.mock('@/lib/sales-access', () => ({
  salesClosedResponse: async () => (sw.open ? null : new Response(JSON.stringify({ error: 'Not found' }), { status: 404 })),
}));
vi.mock('@/lib/audit-log', () => ({ recordAdminAction: (...a: unknown[]) => audit(...a) }));

const { copyPlan, lastKnocked, zipsOutsideTerritory } = await import('@/lib/sales-assignments');
const { countVisits } = await import('@/lib/sales-visits');
const { texasDate, addDaysToDate, texasDayStartUtc } = await import('@/lib/texas-time');
const assignments = await import('@/app/api/sales/assignments/route');
const areas = await import('@/app/api/sales/neighbourhoods/route');
const visits = await import('@/app/api/sales/visits/route');

const REP = '11111111-1111-4111-8111-111111111111';
const REP2 = '22222222-2222-4222-8222-222222222222';
const DRIVER = '33333333-3333-4333-8333-333333333333';
const AREA = '44444444-4444-4444-8444-444444444444';
const AREA2 = '55555555-5555-4555-8555-555555555555';
const today = texasDate();
const tomorrow = addDaysToDate(today, 1);

const req = (method: string, path: string, body?: unknown) =>
  new Request(`https://x.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const row = (over: Record<string, unknown> = {}) => ({
  assignment_date: tomorrow,
  associate_id: REP,
  rep_code: 'P1-W1-AB',
  territory_id: 'P1',
  neighbourhood_id: AREA,
  target_doors: 40,
  target_prospects: 5,
  target_bookings: 1,
  notes: 'Start at the park',
  ...over,
});

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
  who.role = 'sales_manager';
  who.id = 'mgr-1';
  sw.open = true;
  audit.mockReset();
  db = fakeDb(
    {
      customers: [
        { id: REP, full_name: 'Ada Field', role: 'rep' },
        { id: REP2, full_name: 'Bo Door', role: 'rep' },
        { id: DRIVER, full_name: 'Dee Driver', role: 'driver' },
      ],
      reps: [
        { code: 'P1-W1-AB', territory_id: 'P1', login_customer_id: REP, active: true },
        { code: 'P1-W1-BD', territory_id: 'P1', login_customer_id: REP2, active: true },
      ],
      territories: [
        { id: 'P1', name: 'Plano West' },
        { id: 'F1', name: 'Frisco' },
      ],
      territory_zips: [
        { zip: '75093', territory_id: 'P1' },
        { zip: '75024', territory_id: 'P1' },
        { zip: '75034', territory_id: 'F1' },
      ],
      neighbourhoods: [
        { id: AREA, territory_id: 'P1', name: 'Willow Bend', zips: ['75093'], notes: null, active: true },
        { id: AREA2, territory_id: 'P1', name: 'Legacy', zips: ['75024'], notes: null, active: true },
      ],
      sales_assignments: [],
      sales_visits: [],
    },
    { neighbourhoods: [['territory_id', 'name']], sales_assignments: [['associate_id', 'assignment_date', 'neighbourhood_id']] }
  );
});
afterEach(() => vi.unstubAllEnvs());

describe('Plan rules', () => {
  it('a neighbourhood ZIP must belong to its territory', () => {
    expect(zipsOutsideTerritory(['75093', '75034', '75034'], ['75093', '75024'])).toEqual(['75034']);
  });

  it('copy from today skips anyone already planned and copies each associate once', () => {
    const base = { rep_code: null, territory_id: 'P1', neighbourhood_id: null, target_doors: 10, target_prospects: 1, target_bookings: 0, notes: null };
    const out = copyPlan([{ ...base, associate_id: 'a' }, { ...base, associate_id: 'a' }, { ...base, associate_id: 'b' }], '2027-01-05', new Set(['b']));
    expect(out).toEqual([{ ...base, associate_id: 'a', assignment_date: '2027-01-05', blocks: [] }]);
  });

  it('last knocked is the latest day with a visit, per area or whole territory', async () => {
    const visited = new Set(['1', '2', '4']);
    const k = await lastKnocked(
      [
        { id: '1', assignment_date: '2027-01-02', territory_id: 'P1', neighbourhood_id: 'n1' },
        { id: '2', assignment_date: '2027-01-04', territory_id: 'P1', neighbourhood_id: 'n1' },
        { id: '3', assignment_date: '2027-01-06', territory_id: 'P1', neighbourhood_id: 'n1' },
        { id: '4', assignment_date: '2027-01-03', territory_id: 'F1', neighbourhood_id: null },
      ],
      async (id) => visited.has(id)
    );
    expect(k).toEqual({ neighbourhoods: { n1: '2027-01-04' }, territories: { F1: '2027-01-03' } });
  });

  it('every outcome counts as a door', () => {
    const c = countVisits([{ outcome: 'not_home' }, { outcome: 'interested' }, { outcome: 'not_home' }]);
    expect(c.doors).toBe(3);
    expect(c.byOutcome.not_home).toBe(2);
    expect(c.byOutcome.interested).toBe(1);
  });
});

describe('Who can reach the sales manager routes', () => {
  it('an associate, a driver or a customer is refused', async () => {
    for (const role of ['rep', 'driver', 'customer', 'intake_staff']) {
      who.role = role;
      expect((await assignments.GET(req('GET', '/api/sales/assignments'))).status).toBe(403);
      expect((await areas.GET(req('GET', '/api/sales/neighbourhoods'))).status).toBe(403);
      expect((await visits.GET(req('GET', '/api/sales/visits'))).status).toBe(403);
      expect((await assignments.PUT(req('PUT', '/api/sales/assignments', row()))).status).toBe(403);
    }
    expect(db.tables.sales_assignments).toHaveLength(0);
  });

  it('with the switch closed every route answers not found, and nothing is saved', async () => {
    sw.open = false;
    expect((await assignments.GET(req('GET', '/api/sales/assignments'))).status).toBe(404);
    expect((await assignments.PUT(req('PUT', '/api/sales/assignments', row()))).status).toBe(404);
    expect((await areas.POST(req('POST', '/api/sales/neighbourhoods', { territory_id: 'P1', name: 'North', zips: [] }))).status).toBe(404);
    expect((await visits.GET(req('GET', '/api/sales/visits'))).status).toBe(404);
    expect(db.tables.sales_assignments).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it('the owner can use them too', async () => {
    who.role = 'admin';
    expect((await assignments.GET(req('GET', '/api/sales/assignments'))).status).toBe(200);
  });
});

describe('Neighbourhoods', () => {
  it('adds an area with ZIPs from its territory, audit-logged', async () => {
    const res = await areas.POST(req('POST', '/api/sales/neighbourhoods', { territory_id: 'P1', name: 'Legacy West', zips: ['75024', '75024'] }));
    expect(res.status).toBe(200);
    expect((await res.json()).neighbourhood.zips).toEqual(['75024']);
    expect(audit.mock.calls[0][1]).toMatchObject({ action: 'sales.neighbourhood.create', actor: { id: 'mgr-1' } });
  });

  it('refuses a ZIP from another territory, and a second area with the same name', async () => {
    const bad = await areas.POST(req('POST', '/api/sales/neighbourhoods', { territory_id: 'P1', name: 'Edge', zips: ['75034'] }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain('75034');
    const dup = await areas.POST(req('POST', '/api/sales/neighbourhoods', { territory_id: 'P1', name: 'Willow Bend', zips: [] }));
    expect(dup.status).toBe(409);
  });

  it('switches an area off instead of deleting it', async () => {
    const res = await areas.PATCH(req('PATCH', '/api/sales/neighbourhoods', { id: AREA, active: false }));
    expect(res.status).toBe(200);
    expect(db.tables.neighbourhoods[0].active).toBe(false);
  });
});

describe('The daily plan', () => {
  it('lists associates with their codes, and defaults to tomorrow', async () => {
    const body = await (await assignments.GET(req('GET', '/api/sales/assignments'))).json();
    expect(body.date).toBe(tomorrow);
    expect(body.associates.map((a: { name: string }) => a.name)).toEqual(['Ada Field', 'Bo Door']);
    expect(body.associates[0].codes).toEqual([{ code: 'P1-W1-AB', territory_id: 'P1' }]);
  });

  it('saving twice keeps one row per associate per day, and logs each change', async () => {
    expect((await assignments.PUT(req('PUT', '/api/sales/assignments', row()))).status).toBe(200);
    expect((await assignments.PUT(req('PUT', '/api/sales/assignments', row({ target_doors: 60, neighbourhood_id: null })))).status).toBe(200);
    expect(db.tables.sales_assignments).toHaveLength(1);
    expect(db.tables.sales_assignments[0]).toMatchObject({ target_doors: 60, neighbourhood_id: null, created_by: 'mgr-1' });
    expect(audit.mock.calls.map((c) => c[1].action)).toEqual(['sales.assignment.save', 'sales.assignment.save']);
  });

  it('refuses a non-associate, someone else’s code, an area outside the territory, and a past day', async () => {
    expect((await assignments.PUT(req('PUT', '/api/sales/assignments', row({ associate_id: DRIVER, rep_code: null })))).status).toBe(400);
    expect((await assignments.PUT(req('PUT', '/api/sales/assignments', row({ rep_code: 'P1-W1-BD' })))).status).toBe(400);
    expect((await assignments.PUT(req('PUT', '/api/sales/assignments', row({ territory_id: 'F1', rep_code: null })))).status).toBe(400);
    expect((await assignments.PUT(req('PUT', '/api/sales/assignments', row({ assignment_date: addDaysToDate(today, -1) })))).status).toBe(400);
    expect(db.tables.sales_assignments).toHaveLength(0);
  });

  it('copy from today fills in only the associates not yet planned', async () => {
    db.tables.sales_assignments.push(
      { id: 'a1', ...row({ assignment_date: today }) },
      { id: 'a2', ...row({ assignment_date: today, associate_id: REP2, rep_code: 'P1-W1-BD' }) },
      { id: 'a3', ...row({ associate_id: REP2, rep_code: 'P1-W1-BD', target_doors: 5 }) }
    );
    const res = await assignments.POST(req('POST', '/api/sales/assignments', { action: 'copy', from: today, to: tomorrow }));
    expect((await res.json()).copied).toBe(1);
    const planned = db.tables.sales_assignments.filter((r) => r.assignment_date === tomorrow);
    expect(planned).toHaveLength(2);
    expect(planned.find((r) => r.associate_id === REP2)?.target_doors).toBe(5);
    expect(audit.mock.calls[0][1]).toMatchObject({ action: 'sales.assignment.copy', details: { copied: 1 } });
  });

  it('two rows left by saves at once are cleaned up on the next save, even onto the second row’s area', async () => {
    db.tables.sales_assignments.push(
      { id: 'a1', created_at: '2027-01-01T10:00:00Z', ...row({ neighbourhood_id: AREA }) },
      { id: 'a2', created_at: '2027-01-01T10:00:01Z', ...row({ neighbourhood_id: AREA2 }) }
    );
    const res = await assignments.PUT(req('PUT', '/api/sales/assignments', row({ neighbourhood_id: AREA2 })));
    expect(res.status).toBe(200);
    expect(db.tables.sales_assignments).toHaveLength(1);
    expect(db.tables.sales_assignments[0]).toMatchObject({ id: 'a1', neighbourhood_id: AREA2 });
  });

  it('a day with visits recorded can’t be changed or removed', async () => {
    db.tables.sales_assignments.push({ id: 'a1', ...row({ assignment_date: today }) });
    db.tables.sales_visits.push({ id: 'v1', assignment_id: 'a1', associate_id: REP, outcome: 'not_home', recorded_at: new Date().toISOString() });
    expect((await assignments.PUT(req('PUT', '/api/sales/assignments', row({ assignment_date: today, neighbourhood_id: AREA2 })))).status).toBe(409);
    expect((await assignments.DELETE(req('DELETE', '/api/sales/assignments', { associate_id: REP, assignment_date: today }))).status).toBe(409);
    expect(db.tables.sales_assignments[0].neighbourhood_id).toBe(AREA);
    expect(audit).not.toHaveBeenCalled();
  });

  it('copy leaves out anyone no longer an associate, a switched-off area, and a code no longer theirs', async () => {
    db.tables.sales_assignments.push(
      { id: 'a1', ...row({ assignment_date: today }) },
      { id: 'a2', ...row({ assignment_date: today, associate_id: REP2, rep_code: 'P1-W1-BD', neighbourhood_id: AREA2 }) },
      { id: 'a3', ...row({ assignment_date: today, associate_id: DRIVER, rep_code: null, neighbourhood_id: null }) }
    );
    db.tables.neighbourhoods[1].active = false;
    db.tables.reps[0].active = false;
    const res = await assignments.POST(req('POST', '/api/sales/assignments', { action: 'copy', from: today, to: tomorrow }));
    expect((await res.json()).copied).toBe(1);
    const planned = db.tables.sales_assignments.filter((r) => r.assignment_date === tomorrow);
    expect(planned).toEqual([expect.objectContaining({ associate_id: REP, rep_code: null, neighbourhood_id: AREA })]);
  });

  it('removes an associate from a day, audit-logged', async () => {
    db.tables.sales_assignments.push({ id: 'a1', ...row() });
    const res = await assignments.DELETE(req('DELETE', '/api/sales/assignments', { associate_id: REP, assignment_date: tomorrow }));
    expect(res.status).toBe(200);
    expect(db.tables.sales_assignments).toHaveLength(0);
    expect(audit.mock.calls[0][1].action).toBe('sales.assignment.remove');
  });

  it('shows when the area was last knocked', async () => {
    const yesterday = addDaysToDate(today, -1);
    db.tables.sales_assignments.push({ id: 'old', ...row({ assignment_date: yesterday }) });
    db.tables.sales_visits.push({ id: 'v1', assignment_id: 'old', associate_id: REP, outcome: 'not_home', recorded_at: new Date().toISOString() });
    const body = await (await assignments.GET(req('GET', '/api/sales/assignments'))).json();
    expect(body.lastKnocked.neighbourhoods[AREA]).toBe(yesterday);
  });
});

describe('The team’s visits for a day', () => {
  it('counts doors and outcomes per associate against their target', async () => {
    db.tables.sales_assignments.push({ id: 'a1', ...row({ assignment_date: today, target_doors: 40 }) });
    const at = (mins: number) => new Date(Date.parse(texasDayStartUtc(today)) + mins * 60_000).toISOString();
    db.tables.sales_visits.push(
      { id: 'v1', associate_id: REP, outcome: 'not_home', street: '1 Elm St', unit: null, zip: '75093', notes: null, is_test: false, recorded_at: at(600) },
      { id: 'v2', associate_id: REP, outcome: 'interested', street: '3 Elm St', unit: null, zip: '75093', notes: 'Has suits', is_test: false, recorded_at: at(610) },
      { id: 'v3', associate_id: REP2, outcome: 'do_not_knock', street: '9 Oak Ave', unit: null, zip: '75093', notes: null, is_test: true, recorded_at: at(620) },
      { id: 'old', associate_id: REP, outcome: 'not_home', street: '5 Elm St', unit: null, zip: '75093', notes: null, is_test: false, recorded_at: at(-60) }
    );
    const body = await (await visits.GET(req('GET', `/api/sales/visits?date=${today}`))).json();
    const ada = body.associates.find((a: { name: string }) => a.name === 'Ada Field');
    expect(ada).toMatchObject({ doors: 2, target_doors: 40 });
    expect(ada.byOutcome).toMatchObject({ not_home: 1, interested: 1 });
    expect(body.latest.map((v: { id: string }) => v.id)).toEqual(['v3', 'v2', 'v1']);
  });
});
