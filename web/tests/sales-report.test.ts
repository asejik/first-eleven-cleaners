import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb, type FakeDb } from './helpers/fake-db';

// ---------------------------------------------------------------------------
// Phase 2 manager reports: Associates (AT-15: the same paid orders and commission as the weekly
// payout report), Conversions, and the associate's rank (own counts only). AT-12, AT-13, AT-17.
// ---------------------------------------------------------------------------
let db: FakeDb;
const who: { role: string | null; id: string } = { role: 'sales_manager', id: 'mia' };
const sw = { open: true, mode: 'on' as 'on' | 'field_test', testers: [] as string[] };

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }));
vi.mock('@/lib/supabase/auth-helpers', () => ({
  verifyApiAuth: async (roles: string[]) =>
    who.role && roles.includes(who.role)
      ? { customer: { id: who.id, role: who.role, email: 'a@example.com' } }
      : { errorResponse: new Response('{}', { status: who.role ? 403 : 401 }) },
}));
vi.mock('@/lib/sales-access', () => ({ salesClosedResponse: async () => (sw.open ? null : new Response('{}', { status: 404 })) }));
vi.mock('@/lib/sales-switch', async (original) => ({ ...(await original<Record<string, unknown>>()), getSalesSwitch: async () => ({ mode: sw.mode, testers: sw.testers }) }));
vi.mock('@/lib/error-reporting', async (original) => ({ ...(await original<Record<string, unknown>>()), reportError: vi.fn() }));

const associates = await import('@/app/api/sales/associates/route');
const conversions = await import('@/app/api/sales/conversions/route');
const rank = await import('@/app/api/field/rank/route');
const { buildPayoutReport } = await import('@/lib/rep-payouts');
const { saleStatus } = await import('@/lib/sales-report');

const ADA = '11111111-1111-4111-8111-111111111111';
const BO = '22222222-2222-4222-8222-222222222222';
const DEE = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-12-23T18:00:00Z'; // Wednesday; the payout week is Dec 21 to 27
const WEEK = '2026-12-21';

const rep = (code: string, login: string | null, kind = 'field', name = code) => ({ code, rep_name: name, kind, territory_id: 'P1', active: true, login_customer_id: login, login_linked_at: login ? '2026-11-01T12:00:00Z' : null });
const customer = (id: string, rep_code: string | null, name = `Customer ${id}`) => ({ id, role: 'customer', full_name: name, rep_code, rep_code_at: rep_code ? '2026-12-01T12:00:00Z' : null });
const order = (id: string, customer_id: string, over = {}) => ({
  id, customer_id, status: 'booked', payment_status: 'pending', rep_code: null, prospect_id: null, pickup_date: '2026-12-24', created_at: '2026-12-22T15:00:00Z', ...over,
});
const converted = (order_id: string, customer_id: string, rep_code: string, over = {}) => ({
  id: `conv-${order_id}`, order_id, customer_id, rep_code, rep_kind: 'field', territory_id: 'P1', captured_at: '2026-12-22T20:00:00Z', refunded_at: null, charged_back_at: null, ...over,
});
const prospect = (id: string, owner_id: string, over = {}) => ({ id, owner_id, full_name: `Prospect ${id}`, stage: 'new', is_test: false, merged_at: null, created_at: '2026-12-22T15:00:00Z', ...over });
const visit = (n: number, associate_id: string, over = {}) => ({ id: `v${String(n).padStart(6, '0')}`, associate_id, outcome: 'not_home', is_test: false, recorded_at: '2026-12-22T16:00:00Z', ...over });

const get = async (route: { GET: (r: Request) => Promise<Response> }, path = '') => route.GET(new Request(`https://x.test/api${path}`));
const team = async (week = '') => (await get(associates, week ? `?week=${week}` : '')).json();
const line = async (person: string) => (await team()).associates.find((a: { person: string }) => a.person === person);

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  Object.assign(who, { role: 'sales_manager', id: 'mia' });
  Object.assign(sw, { open: true, mode: 'on', testers: [] });
  db = fakeDb({
    app_settings: [],
    customers: [
      { id: ADA, role: 'rep', full_name: 'Ada Obi', rep_code: null },
      { id: BO, role: 'rep', full_name: 'Bo Chen', rep_code: null },
      { id: DEE, role: 'driver', full_name: 'Dee Cole', rep_code: null },
    ],
    reps: [rep('1D-W1-AO', ADA), rep('2D-W1-AO', ADA), rep('1D-W1-BC', BO), rep('9D-W1-DC', DEE, 'driver')],
    orders: [], prospects: [], sales_visits: [], rep_conversions: [], rep_write_offs: [], sales_assignments: [], territories: [{ id: 'P1', name: 'Plano' }], neighbourhoods: [],
  });
});
afterEach(() => vi.useRealTimers());

describe('who can open the reports', () => {
  it.each([['associates', associates], ['conversions', conversions]] as const)('%s: managers and the owner only, and closed with the switch', async (_n, route) => {
    for (const role of ['rep', 'driver', 'intake_staff', 'customer']) {
      who.role = role;
      expect((await get(route)).status).toBe(403);
    }
    who.role = null;
    expect((await get(route)).status).toBe(401);
    who.role = 'admin';
    expect((await get(route)).status).toBe(200);
    sw.open = false;
    expect((await get(route)).status).toBe(404);
  });
});

describe('Associates', () => {
  it('AT-15: shows the payout report’s paid orders and commission, a person’s codes on one line', async () => {
    db.tables.customers.push(customer('c1', '1D-W1-AO'), customer('c2', '2D-W1-AO'), customer('c3', '1D-W1-BC'), customer('c4', '1D-W1-AO'), customer('c5', '9D-W1-DC'));
    db.tables.orders.push(
      order('o1', 'c1', { payment_status: 'charged' }), order('o2', 'c2', { payment_status: 'charged' }), order('o3', 'c3', { payment_status: 'charged' }),
      order('o4', 'c4', { payment_status: 'charged', created_at: '2026-12-01T15:00:00Z' }), order('o5', 'c5', { payment_status: 'charged' })
    );
    db.tables.rep_conversions.push(
      converted('o1', 'c1', '1D-W1-AO'), converted('o2', 'c2', '2D-W1-AO'), converted('o3', 'c3', '1D-W1-BC'),
      // Paid weeks ago, its chargeback lost this week: comes off this week's commission
      converted('o4', 'c4', '1D-W1-AO', { captured_at: '2026-12-01T20:00:00Z', charged_back_at: '2026-12-22T20:00:00Z' }),
      converted('o5', 'c5', '9D-W1-DC', { rep_kind: 'driver' })
    );
    const payout = await buildPayoutReport(db as never, WEEK);
    const { associates: lines } = await team();
    for (const [person, codes] of [[ADA, ['1D-W1-AO', '2D-W1-AO']], [BO, ['1D-W1-BC']]] as const) {
      const rows = payout.rows.filter((r) => (codes as readonly string[]).includes(r.code));
      const l = lines.find((a: { person: string }) => a.person === person);
      expect(l.codes).toEqual(codes);
      expect(l.paid).toBe(rows.reduce((n, r) => n + r.verified, 0));
      expect(l.commission).toBeCloseTo(rows.reduce((n, r) => n + r.amount, 0), 2);
      expect(l.adjustment).toBeCloseTo(rows.reduce((n, r) => n + r.adjustment, 0), 2);
    }
    expect((await line(ADA)).paid).toBe(2);
    expect((await line(ADA)).adjustment).toBeGreaterThan(0);
    // A driver with referral cards isn't an associate
    expect(lines.map((l: { person: string }) => l.person)).not.toContain(DEE);
  });

  it('counts past 1,000 records', async () => {
    for (let i = 0; i < 2300; i++) db.tables.sales_visits.push(visit(i, ADA));
    expect((await line(ADA)).doors).toBe(2300);
  });

  it('keeps to the Dallas week, and lists associates with nothing yet', async () => {
    db.tables.sales_visits.push(
      visit(1, ADA, { recorded_at: '2026-12-21T05:59:00Z' }), // Sunday night in Dallas
      visit(2, ADA, { recorded_at: '2026-12-21T06:00:00Z' }),
      visit(3, ADA, { recorded_at: '2026-12-28T06:00:00Z' }) // the next Monday
    );
    expect((await line(ADA)).doors).toBe(1);
    expect(await line(BO)).toMatchObject({ doors: 0, paid: 0, commission: 0 });
    // Any day of a week opens that week
    expect((await team('2026-12-20')).week).toBe('2026-12-14');
  });

  it('works out conversion from the week’s own prospects, leaving out merged ones and existing customers', async () => {
    db.tables.prospects.push(
      prospect('p1', ADA), prospect('p2', ADA), prospect('p3', ADA, { stage: 'customer' }), prospect('p4', ADA, { merged_at: '2026-12-22T17:00:00Z' }),
      prospect('p5', ADA, { created_at: '2026-12-10T15:00:00Z' })
    );
    db.tables.customers.push(customer('c1', '1D-W1-AO'), customer('c2', '1D-W1-AO'), customer('c3', '1D-W1-AO'));
    db.tables.orders.push(
      order('o1', 'c1', { prospect_id: 'p1' }),
      order('o2', 'c2', { prospect_id: 'p2', status: 'cancelled' }),
      order('o3', 'c3', { prospect_id: 'p5' })
    );
    // p5 was registered in an earlier week: a booking this week, not part of this week's conversion
    expect(await line(ADA)).toMatchObject({ prospects: 3, prospectsOpen: 2, prospectsBooked: 1, bookings: 2 });
  });

  it('leaves field-test records out once the tools are on, and says how many', async () => {
    db.tables.sales_visits.push(visit(1, ADA, { is_test: true }), visit(2, ADA));
    db.tables.prospects.push(prospect('p1', ADA, { is_test: true }));
    expect(await line(ADA)).toMatchObject({ doors: 1, prospects: 0 });
    expect((await team()).testLeftOut).toBe(2);
    Object.assign(sw, { mode: 'field_test', testers: [ADA] });
    expect(await line(ADA)).toMatchObject({ doors: 2, prospects: 1 });
    expect((await team()).testLeftOut).toBe(0);
  });

  it('lists an associate’s past days with the doors recorded, not days still to come', async () => {
    const plan = (id: string, assignment_date: string, over = {}) => ({ id, assignment_date, associate_id: ADA, territory_id: 'P1', neighbourhood_id: null, target_doors: 60, target_prospects: 10, target_bookings: 3, ...over });
    db.tables.sales_assignments.push(plan('a1', '2026-12-22'), plan('a2', '2026-12-24'), plan('a3', '2026-12-21', { associate_id: BO }));
    db.tables.sales_visits.push(visit(1, ADA), visit(2, ADA), visit(3, BO));
    const { days } = await (await get(associates, `?history=${ADA}`)).json();
    expect(days).toEqual([expect.objectContaining({ date: '2026-12-22', territory: 'Plano', doors: 2, target_doors: 60 })]);
    expect((await get(associates, '?history=nope')).status).toBe(400);
  });
});

it('answers with an error, never $0, when the payout data can’t be read', async () => {
  const real = db.from;
  db.from = ((table: string) => {
    const b = real(table);
    if (table === 'rep_write_offs') Object.assign(b, { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: 'down' } }).then(ok) });
    return b;
  }) as typeof db.from;
  expect((await get(associates)).status).toBe(500);
});

describe('Conversions', () => {
  const list = async (days = 30) => (await get(conversions, `?days=${days}`)).json();

  it('lists each customer once: from a prospect’s link, or a first order on a field code', async () => {
    db.tables.customers.push(
      customer('c1', '1D-W1-AO', 'Maria Lopez'), customer('c2', '1D-W1-BC', 'Sam Hill'), customer('c3', '9D-W1-DC'), customer('c4', null), customer('c5', '9D-W1-DC')
    );
    db.tables.prospects.push(prospect('p1', ADA, { full_name: 'Maria L.' }), prospect('p2', BO));
    db.tables.orders.push(
      order('o1', 'c1', { prospect_id: 'p1' }), order('o1b', 'c1', { created_at: '2026-12-23T15:00:00Z' }),
      order('o2', 'c2'),
      order('o3', 'c3', { rep_code: '1D-W1-AO' }), // their first code is a driver's card, so the driver is paid
      order('o4', 'c4'),
      order('o5', 'c5', { prospect_id: 'p2' }) // a driver's code, but the prospect's own link
    );
    const { sales } = await list();
    expect(sales.map((s: { id: string; name: string; associate: string }) => [s.id, s.name, s.associate]).sort()).toEqual([
      ['o1', 'Maria L.', 'Ada Obi'], ['o2', 'Sam', 'Bo Chen'], ['o5', 'Prospect p2', 'Bo Chen'],
    ]);
  });

  it('counts the first order that wasn’t cancelled, and shows a cancelled one when it’s all there is', async () => {
    db.tables.customers.push(customer('c1', '1D-W1-AO'), customer('c2', '1D-W1-AO'));
    db.tables.orders.push(
      order('o1', 'c1', { status: 'cancelled', created_at: '2026-12-20T15:00:00Z' }), order('o2', 'c1', { status: 'delivered', payment_status: 'charged' }),
      order('o3', 'c2', { status: 'cancelled' })
    );
    const { sales, counts } = await list();
    expect(sales.map((s: { id: string; status: string }) => [s.id, s.status]).sort()).toEqual([['o2', 'delivered_paid'], ['o3', 'cancelled']]);
    expect(counts).toEqual({ delivered_paid: 1, cancelled: 1 });
  });

  it('doesn’t count a regular customer who types a code on a later order', async () => {
    db.tables.customers.push({ ...customer('c1', '1D-W1-AO'), rep_code_at: '2026-12-22T15:00:00Z' });
    db.tables.orders.push(order('o1', 'c1', { created_at: '2026-10-01T15:00:00Z', status: 'delivered', payment_status: 'charged' }), order('o2', 'c1', { rep_code: '1D-W1-AO' }));
    expect((await list(0)).sales).toEqual([]);
    // Unless that first order did earn the commission: the payout report decides
    db.tables.rep_conversions.push(converted('o1', 'c1', '1D-W1-AO'));
    expect((await list(0)).sales).toHaveLength(1);
  });

  it('counts a code typed on the first booking when it’s cancelled and booked again without it', async () => {
    db.tables.customers.push({ ...customer('c1', '1D-W1-AO'), rep_code_at: '2026-12-20T15:00:05Z' });
    db.tables.orders.push(order('o1', 'c1', { created_at: '2026-12-20T15:00:00Z', status: 'cancelled', rep_code: '1D-W1-AO' }), order('o2', 'c1'));
    expect((await list()).sales).toEqual([expect.objectContaining({ id: 'o2', associate: 'Ada Obi' })]);
  });

  it('keeps the prospect when the linked booking is cancelled and booked again', async () => {
    db.tables.prospects.push(prospect('p1', ADA, { full_name: 'Maria L.' }), prospect('p2', BO));
    db.tables.customers.push(customer('c1', '1D-W1-AO'), customer('c2', '9D-W1-DC'));
    for (const [c, p] of [['c1', 'p1'], ['c2', 'p2']]) {
      db.tables.orders.push(order(`${c}-a`, c, { prospect_id: p, status: 'cancelled', created_at: '2026-12-21T15:00:00Z' }), order(`${c}-b`, c));
    }
    const { sales } = await list();
    expect(sales.map((s: { id: string; name: string; associate: string; from_prospect: boolean }) => [s.id, s.name, s.associate, s.from_prospect]).sort()).toEqual([
      ['c1-b', 'Maria L.', 'Ada Obi', true], ['c2-b', 'Prospect p2', 'Bo Chen', true],
    ]);
    expect(await line(ADA)).toMatchObject({ prospectsBooked: 1, bookings: 1 });
  });

  it('leaves out bookings from field-test prospects once the tools are on', async () => {
    db.tables.prospects.push(prospect('p1', ADA, { is_test: true }));
    db.tables.customers.push(customer('c1', '1D-W1-AO'));
    db.tables.orders.push(order('o1', 'c1', { prospect_id: 'p1' }));
    expect(await list()).toMatchObject({ sales: [], testLeftOut: 1 });
    expect((await line(ADA)).bookings).toBe(0);
    Object.assign(sw, { mode: 'field_test', testers: [ADA] });
    expect((await list()).sales).toHaveLength(1);
    expect((await line(ADA)).bookings).toBe(1);
  });

  it('shows a lost dispute even without a commission record, and not one still open or won', async () => {
    const dispute = (id: string, order_id: string, state: string) => ({ id, order_id, triggered_by: 'Square Dispute Gateway', note: `CARD DISPUTE: Square Dispute d1 (${state}): $40.00 under review.` });
    db.tables.prospects.push(prospect('p1', ADA), prospect('p2', ADA));
    db.tables.customers.push(customer('c1', null), customer('c2', null));
    db.tables.orders.push(order('o1', 'c1', { prospect_id: 'p1', payment_status: 'charged', status: 'delivered' }), order('o2', 'c2', { prospect_id: 'p2', payment_status: 'charged', status: 'delivered' }));
    db.tables.order_events = [dispute('e1', 'o1', 'EVIDENCE_REQUIRED'), dispute('e2', 'o1', 'LOST'), dispute('e3', 'o2', 'WON')];
    expect((await list()).counts).toEqual({ charged_back: 1, delivered_paid: 1 });
  });

  it('keeps to the period, by the day booked', async () => {
    db.tables.customers.push(customer('c1', '1D-W1-AO'), customer('c2', '1D-W1-AO'));
    db.tables.orders.push(order('o1', 'c1'), order('o2', 'c2', { created_at: '2026-10-01T15:00:00Z', rep_code: '1D-W1-AO' }));
    expect((await list(7)).sales).toHaveLength(1);
    expect((await list(0)).sales).toHaveLength(2);
  });

  it('never returns a total, a payment detail, a full customer name or an order number', async () => {
    db.tables.customers.push({ ...customer('c1', '1D-W1-AO', 'Sam Hill'), phone: '+12145550101', email: 'sam@example.com' });
    db.tables.orders.push(order('o1', 'c1', { total: 88.42, payment_id: 'sq_1', order_number: 'FE-1234' }));
    const text = JSON.stringify(await list());
    for (const secret of ['88.42', 'sq_1', 'FE-1234', 'Hill', '2145550101', 'sam@example.com']) expect(text).not.toContain(secret);
  });

  it('counts past 1,000 bookings', async () => {
    for (let i = 0; i < 1200; i++) {
      const n = String(i).padStart(5, '0');
      db.tables.customers.push(customer(`c${n}`, '1D-W1-AO'));
      db.tables.orders.push(order(`o${n}`, `c${n}`));
    }
    const body = await list();
    expect(body.counts.booked).toBe(1200);
    expect(body.sales).toHaveLength(500);
    expect(body.limited).toBe(true);
  });

  it.each([
    ['booked', 'pending', {}, 'booked'],
    ['in_cleaning', 'charged', {}, 'paid'],
    ['delivered', 'failed', {}, 'delivered'],
    ['delivered', 'charged', {}, 'delivered_paid'],
    ['delivered', 'refunded', {}, 'refunded'],
    ['delivered', 'charged', { chargedBack: true }, 'charged_back'],
    ['cancelled', 'pending', {}, 'cancelled'],
    ['cancelled', 'refunded', {}, 'refunded'],
  ])('%s and %s %j reads %s', (status, payment_status, lost, expected) => {
    expect(saleStatus({ status, payment_status }, { refunded: false, chargedBack: false, ...lost })).toBe(expected);
  });
});

describe('Team rank on the phone', () => {
  const standing = async () => (await (await get(rank)).json()).standing;

  it('gives the associate their own place and counts, and nothing about anyone else', async () => {
    db.tables.customers.push(customer('c1', '1D-W1-BC'));
    db.tables.orders.push(order('o1', 'c1', { payment_status: 'charged' }));
    db.tables.rep_conversions.push(converted('o1', 'c1', '1D-W1-BC'));
    for (let i = 0; i < 5; i++) db.tables.sales_visits.push(visit(i, ADA));
    Object.assign(who, { role: 'rep', id: ADA });
    // One paid order beats any number of doors
    expect(await standing()).toEqual({ rank: 2, of: 2, doors: 5, prospects: 0, bookings: 0, paid: 0 });
    const text = await (await get(rank)).text();
    for (const secret of ['Bo', 'commission', '1D-W1-BC', '$']) expect(text).not.toContain(secret);
    who.id = BO;
    expect(await standing()).toMatchObject({ rank: 1, paid: 1 });
  });

  it('ranks on orders won in the field, not driver cards held by the same person', async () => {
    db.tables.reps.push(rep('9D-W1-AO', ADA, 'driver'));
    db.tables.customers.push(customer('c1', '9D-W1-AO'));
    db.tables.orders.push(order('o1', 'c1', { payment_status: 'charged' }));
    db.tables.rep_conversions.push(converted('o1', 'c1', '9D-W1-AO', { rep_kind: 'driver' }));
    db.tables.sales_visits.push(visit(1, BO));
    expect(await line(ADA)).toMatchObject({ paid: 1, cardPaid: 1, bookings: 0, commission: 5 });
    Object.assign(who, { role: 'rep', id: ADA });
    expect(await standing()).toMatchObject({ rank: null, paid: 0 });
    who.id = BO;
    expect((await standing()).rank).toBe(1);
  });

  it('shares a place for equal results, and gives none before anything is recorded', async () => {
    Object.assign(who, { role: 'rep', id: ADA });
    expect(await standing()).toMatchObject({ rank: null, of: 2 });
    db.tables.sales_visits.push(visit(1, ADA), visit(2, BO));
    expect((await standing()).rank).toBe(1);
    who.id = BO;
    expect((await standing()).rank).toBe(1);
  });

  it('counts only the people in the field test while it runs, and has no place for the owner', async () => {
    Object.assign(sw, { mode: 'field_test', testers: [ADA] });
    Object.assign(who, { role: 'rep', id: ADA });
    expect((await standing()).of).toBe(1);
    Object.assign(who, { role: 'admin', id: 'owner' });
    expect(await standing()).toBeNull();
  });

  it('is closed to drivers and with the switch off', async () => {
    who.role = 'driver';
    expect((await get(rank)).status).toBe(403);
    who.role = 'rep';
    sw.open = false;
    expect((await get(rank)).status).toBe(404);
  });
});
