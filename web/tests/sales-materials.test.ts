import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb, type FakeDb } from './helpers/fake-db';

// ---------------------------------------------------------------------------
// Phase 2 starter bags and materials: handing one out lowers the associate's stock, and the
// manager sees who, where and when (AT-6); counted once however often the phone re-sends (AT-9);
// associates see only their own (AT-12); stock movements are audit-logged (AT-16); AT-17.
// ---------------------------------------------------------------------------
let db: FakeDb;
let failInsertOnce: string | null = null;
const who: { role: string | null; id: string } = { role: 'rep', id: '' };
const sw = { open: true, mode: 'on' as 'on' | 'field_test' };

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const b = db.from(table);
      const insert = b.insert.bind(b);
      b.insert = (rows) => {
        if (failInsertOnce === table) {
          failInsertOnce = null;
          throw new Error('connection lost');
        }
        return insert(rows);
      };
      return b;
    },
  }),
}));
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
vi.mock('@/lib/error-reporting', async (original) => ({ ...(await original<Record<string, unknown>>()), reportError: vi.fn() }));

const { STARTER_BAG_ID, stockFlag, waitingHandOuts } = await import('@/lib/sales-materials');
const { payoutWeekOf } = await import('@/lib/rep-payouts');
const { addDaysToDate } = await import('@/lib/texas-time');
const handOuts = await import('@/app/api/field/materials/route');
const visits = await import('@/app/api/field/visits/route');
const today = await import('@/app/api/field/today/route');
const manager = await import('@/app/api/sales/materials/route');

const ADA = '11111111-1111-4111-8111-111111111111';
const BO = '22222222-2222-4222-8222-222222222222';
const MIA = '33333333-3333-4333-8333-333333333333';
const PAT = '55555555-5555-4555-8555-555555555555';
const HANGER = '66666666-6666-4666-8666-666666666666';
const uuid = (n: number) => `9a9a9a9a-0000-4000-8000-${String(n).padStart(12, '0')}`;

const post = (route: { POST: (r: Request) => Promise<Response> }, body: unknown) =>
  route.POST(new Request('https://x.test/api', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));
const handOut = (over: Record<string, unknown> = {}) => ({ client_id: uuid(1), material_id: STARTER_BAG_ID, quantity: 1, street: '1234 Elm St', zip: '75093', recorded_at: new Date().toISOString(), ...over });
const visit = (over: Record<string, unknown> = {}) => ({ client_id: uuid(1), street: '1234 Elm St', zip: '75093', outcome: 'interested', starter_bag: true, recorded_at: new Date().toISOString(), ...over });
const stock = (over: Record<string, unknown> = {}) => ({ action: 'give', client_id: uuid(90), material_id: STARTER_BAG_ID, associate_id: ADA, quantity: 20, ...over });
const as = (role: string | null, id: string) => {
  who.role = role;
  who.id = id;
};
const asManager = () => as('sales_manager', MIA);
const view = async (week?: string) => (await manager.GET(new Request(`https://x.test/api/sales/materials${week ? `?week=${week}` : ''}`))).json();
const bagsOnHand = async () => {
  const body = await (await today.GET(new Request('https://x.test/api/field/today'))).json();
  return body.materials.find((m: { id: string }) => m.id === STARTER_BAG_ID)?.on_hand;
};
const issues = () => db.tables.material_issues;
const audits = () => db.tables.admin_audit_logs;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
  as('rep', ADA);
  sw.open = true;
  sw.mode = 'on';
  failInsertOnce = null;
  const tables: Record<string, Record<string, unknown>[]> = {
    customers: [
      { id: ADA, full_name: 'Ada Bell', role: 'rep' },
      { id: BO, full_name: 'Bo Cole', role: 'rep' },
      { id: MIA, full_name: 'Mia Dean', role: 'sales_manager' },
      { id: PAT, full_name: 'Pat Customer', role: 'customer' },
    ],
    territory_zips: [{ zip: '75093', territory_id: 'P1' }],
    territories: [{ id: 'P1', name: 'Plano West' }],
    sales_materials: [
      { id: STARTER_BAG_ID, name: 'Starter bag', unit_cost: null, active: true },
      { id: HANGER, name: 'Door hanger', unit_cost: 0.4, active: true },
    ],
    material_issues: [],
    sales_assignments: [],
    sales_visits: [],
    contact_suppressions: [],
    follow_ups: [],
    consent_records: [],
    admin_audit_logs: [],
    prospects: [
      { id: uuid(50), owner_id: ADA, full_name: 'Sam Park', street: '7 Oak Ave', unit: null, zip: '75093', territory_id: 'P1', merged_at: null, stage: 'new', created_at: '2026-01-01T00:00:00Z' },
      { id: uuid(51), owner_id: BO, full_name: 'Lee Fox', street: '9 Oak Ave', unit: null, zip: '75093', territory_id: 'P1', merged_at: null, stage: 'new', created_at: '2026-01-01T00:00:00Z' },
    ],
  };
  // The material_stock view (20261222_material_handouts.sql)
  Object.defineProperty(tables, 'material_stock', {
    get: () => {
      const out = new Map<string, Record<string, unknown>>();
      for (const i of tables.material_issues) {
        const key = `${i.associate_id}:${i.material_id}`;
        const row = out.get(key) ?? { associate_id: i.associate_id, material_id: i.material_id, given: 0, handed_out: 0, returned: 0 };
        const col = { stock_in: 'given', handed_out: 'handed_out', returned: 'returned' }[i.kind as string] as string;
        row[col] = (row[col] as number) + (i.quantity as number);
        out.set(key, row);
      }
      return [...out.values()];
    },
  });
  db = fakeDb(tables, { material_issues: [['client_id']], sales_visits: [['client_id']], sales_materials: [['name']], contact_suppressions: [['kind', 'value']] });
});
afterEach(() => vi.unstubAllEnvs());

describe('Who can use them', () => {
  it('drivers, intake staff, customers and visitors are refused; associates can’t reach the manager’s side', async () => {
    for (const role of ['driver', 'intake_staff', 'customer', null]) {
      as(role, ADA);
      const expected = role ? 403 : 401;
      expect((await post(handOuts, handOut())).status).toBe(expected);
      expect((await post(manager, stock())).status).toBe(expected);
      expect((await manager.GET(new Request('https://x.test/api'))).status).toBe(expected);
    }
    as('rep', ADA);
    expect((await post(manager, stock())).status).toBe(403);
    expect((await manager.GET(new Request('https://x.test/api'))).status).toBe(403);
    expect(issues()).toHaveLength(0);
  });

  it('with the switch closed, everything answers not found (AT-17)', async () => {
    sw.open = false;
    expect((await post(handOuts, handOut())).status).toBe(404);
    as('admin', MIA);
    expect((await post(manager, stock())).status).toBe(404);
    expect((await manager.GET(new Request('https://x.test/api'))).status).toBe(404);
  });
});

describe('Handing out (AT-6)', () => {
  it('lowers the associate’s own stock, and no one else’s', async () => {
    asManager();
    await post(manager, stock());
    await post(manager, stock({ client_id: uuid(91), associate_id: BO, quantity: 10 }));
    as('rep', ADA);
    expect(await bagsOnHand()).toBe(20);
    expect((await post(handOuts, handOut({ quantity: 2 }))).status).toBe(200);
    expect(await bagsOnHand()).toBe(18);
    as('rep', BO);
    expect(await bagsOnHand()).toBe(10);
  });

  it('keeps the address, area and the phone’s time for an address', async () => {
    const at = new Date(Date.now() - 3_600_000).toISOString();
    await post(handOuts, handOut({ unit: 'Apt 4', recorded_at: at }));
    expect(issues()[0]).toMatchObject({ kind: 'handed_out', associate_id: ADA, street: '1234 Elm St', unit: 'Apt 4', home_key: '1234|elm|4|75093', territory_id: 'P1', recorded_at: at, is_test: false });
  });

  it('a hand-out to a prospect copies none of their address', async () => {
    await post(handOuts, handOut({ prospect_id: uuid(50), street: null, zip: null }));
    expect(issues()[0]).toMatchObject({ prospect_id: uuid(50), territory_id: 'P1' });
    expect(issues()[0].street).toBeUndefined();
  });

  it('someone else’s prospect is refused, without saying whose', async () => {
    const res = await post(handOuts, handOut({ prospect_id: uuid(51), street: null, zip: null }));
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).not.toMatch(/Bo|Lee/);
    expect(issues()).toHaveLength(0);
  });

  it('sent twice, or twice at once, it counts once (AT-9)', async () => {
    await Promise.all([post(handOuts, handOut()), post(handOuts, handOut())]);
    expect((await post(handOuts, handOut())).status).toBe(200);
    expect(issues()).toHaveLength(1);
    as('rep', BO);
    expect((await post(handOuts, handOut())).status).toBe(409);
  });

  it('one queued under another login waits (401)', async () => {
    expect((await post(handOuts, handOut({ owner_id: BO }))).status).toBe(401);
    expect(issues()).toHaveLength(0);
  });

  it('is recorded with no stock logged, or after the item is switched off', async () => {
    db.tables.sales_materials[0].active = false;
    expect((await post(handOuts, handOut())).status).toBe(200);
    db.tables.sales_materials[0].active = true;
    expect(await bagsOnHand()).toBe(-1);
  });

  it('refuses no address, a bad quantity and an unknown item', async () => {
    expect((await post(handOuts, handOut({ street: 'Elm Street' }))).status).toBe(400);
    expect((await post(handOuts, handOut({ street: null, zip: null }))).status).toBe(400);
    for (const quantity of [0, -1, 1.5, 51]) expect((await post(handOuts, handOut({ quantity }))).status).toBe(400);
    expect((await post(handOuts, handOut({ material_id: uuid(77) }))).status).toBe(400);
    expect(issues()).toHaveLength(0);
  });

  it('marks field-test hand-outs', async () => {
    sw.mode = 'field_test';
    await post(handOuts, handOut());
    expect(issues()[0].is_test).toBe(true);
  });

  it('associates see no costs', async () => {
    const text = await (await today.GET(new Request('https://x.test/api/field/today'))).text();
    expect(text).toContain('Door hanger');
    expect(text).not.toContain('cost');
  });
});

describe('The tick on Record a visit', () => {
  it('takes one bag off with the visit; without the tick, none', async () => {
    await post(visits, visit());
    expect(issues()).toEqual([expect.objectContaining({ material_id: STARTER_BAG_ID, quantity: 1, associate_id: ADA, visit_id: db.tables.sales_visits[0].id, territory_id: 'P1' })]);
    await post(visits, visit({ client_id: uuid(2), starter_bag: false }));
    await post(visits, visit({ client_id: uuid(3), starter_bag: undefined }));
    expect(issues()).toHaveLength(1);
  });

  it('a bag that wasn’t saved the first time is added by the re-send, once', async () => {
    failInsertOnce = 'material_issues';
    expect((await post(visits, visit())).status).toBe(500);
    expect(db.tables.sales_visits).toHaveLength(1);
    expect(issues()).toHaveLength(0);
    expect((await post(visits, visit())).status).toBe(200);
    expect((await post(visits, visit())).status).toBe(200);
    expect(db.tables.sales_visits).toHaveLength(1);
    expect(issues()).toHaveLength(1);
  });

  it('another associate re-sending the visit adds nothing', async () => {
    await post(visits, visit({ starter_bag: false }));
    as('rep', BO);
    expect((await post(visits, visit())).status).toBe(409);
    expect(issues()).toHaveLength(0);
  });
});

describe('The manager’s stock', () => {
  beforeEach(asManager);

  it('gives and takes back, each once per press, in the audit log (AT-16)', async () => {
    await post(manager, stock());
    await post(manager, stock());
    await post(manager, stock({ action: 'take_back', client_id: uuid(91), quantity: 5 }));
    const body = await view();
    expect(body.stock).toEqual([expect.objectContaining({ name: 'Ada Bell', given: 20, returned: 5, handed_out: 0, on_hand: 15 })]);
    expect(audits().map((a) => [a.action, a.target_id, a.admin_id])).toEqual([
      ['sales.stock.give', ADA, MIA],
      ['sales.stock.take_back', ADA, MIA],
    ]);
  });

  it('can’t take back more than they hold, nor give to a customer or an item that’s off', async () => {
    await post(manager, stock({ quantity: 3 }));
    const res = await post(manager, stock({ action: 'take_back', client_id: uuid(91), quantity: 4 }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('They have 3 on hand.');
    expect((await post(manager, stock({ client_id: uuid(92), associate_id: PAT }))).status).toBe(400);
    db.tables.sales_materials[0].active = false;
    expect((await post(manager, stock({ client_id: uuid(93) }))).status).toBe(409);
    expect(issues()).toHaveLength(1);
  });

  it('takes stock back from someone who has left', async () => {
    await post(manager, stock());
    db.tables.customers[0].role = 'customer';
    expect((await post(manager, stock({ action: 'take_back', client_id: uuid(91) }))).status).toBe(200);
    expect((await view()).stock[0]).toMatchObject({ name: 'Ada Bell', on_hand: 0 });
  });

  it('adds, renames, prices and switches off items, audit-logged', async () => {
    expect((await post(manager, { action: 'add_item', name: 'Referral card' })).status).toBe(200);
    expect((await post(manager, { action: 'add_item', name: 'Referral card' })).status).toBe(409);
    expect((await post(manager, { action: 'update_item', id: STARTER_BAG_ID, name: 'Welcome bag', unit_cost: 2.5 })).status).toBe(200);
    expect((await post(manager, { action: 'update_item', id: HANGER, active: false })).status).toBe(200);
    expect((await post(manager, { action: 'update_item', id: HANGER })).status).toBe(400);
    expect((await post(manager, { action: 'update_item', id: HANGER, unit_cost: -1 })).status).toBe(400);
    expect(db.tables.sales_materials[0]).toMatchObject({ name: 'Welcome bag', unit_cost: 2.5, active: true });
    expect(db.tables.sales_materials[2]).toMatchObject({ name: 'Referral card', unit_cost: null });
    expect(audits().map((a) => a.action)).toEqual(['sales.material.create', 'sales.material.update', 'sales.material.update']);
  });
});

describe('Who handed out what, where and when', () => {
  it('lists the week with the address from the visit, the prospect or the hand-out, and totals', async () => {
    await post(visits, visit());
    await post(handOuts, handOut({ client_id: uuid(2), prospect_id: uuid(50), street: null, zip: null, quantity: 2 }));
    as('rep', BO);
    await post(handOuts, handOut({ client_id: uuid(3), street: '5 Far Rd', zip: '79901', material_id: HANGER }));
    asManager();
    await post(manager, stock());
    const body = await view();
    expect(body.handOuts).toHaveLength(3);
    const seen = body.handOuts.map((h: Record<string, unknown>) => [h.associate_name, h.quantity, h.prospect_name, h.address]);
    expect(seen).toEqual(expect.arrayContaining([['Ada Bell', 1, null, '1234 Elm St, 75093'], ['Ada Bell', 2, 'Sam Park', '7 Oak Ave, 75093'], ['Bo Cole', 1, null, '5 Far Rd, 79901']]));
    expect(body.byAssociate).toEqual([
      { key: ADA, name: 'Ada Bell', items: { [STARTER_BAG_ID]: 3 } },
      { key: BO, name: 'Bo Cole', items: { [HANGER]: 1 } },
    ]);
    expect(body.byArea.map((a: { name: string }) => a.name)).toEqual(['P1 Plano West', 'Outside the territories']);
  });

  it('shows one Monday-to-Sunday Dallas week at a time', async () => {
    const thisWeek = payoutWeekOf(new Date());
    const lastWeek = addDaysToDate(thisWeek, -7);
    await post(handOuts, handOut({ recorded_at: `${addDaysToDate(lastWeek, 2)}T18:00:00Z` }));
    // Late Sunday evening in Dallas is Monday in UTC: still last week
    await post(handOuts, handOut({ client_id: uuid(2), recorded_at: `${thisWeek}T03:00:00Z` }));
    asManager();
    expect((await view()).handOuts).toHaveLength(0);
    const body = await view(addDaysToDate(lastWeek, 4));
    expect(body).toMatchObject({ week: lastWeek, thisWeek });
    expect(body.handOuts).toHaveLength(2);
    expect((await view('nonsense')).week).toBe(thisWeek);
  });
});

describe('Shared rules', () => {
  it('flags low stock and a count that’s off', () => {
    expect([-1, 0, 5, 6].map(stockFlag)).toEqual(['off', 'low', 'low', null]);
  });

  it('counts what’s still waiting on the phone', () => {
    const items = [
      { kind: 'visit', payload: { starter_bag: true } },
      { kind: 'visit', payload: { starter_bag: false } },
      { kind: 'hand_out', payload: { material_id: STARTER_BAG_ID, quantity: 3 } },
      { kind: 'hand_out', payload: { material_id: HANGER, quantity: 2 } },
    ];
    expect(waitingHandOuts(items, STARTER_BAG_ID)).toBe(4);
    expect(waitingHandOuts(items, HANGER)).toBe(2);
  });
});
