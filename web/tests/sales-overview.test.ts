import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb, type FakeDb } from './helpers/fake-db';

// ---------------------------------------------------------------------------
// Phase 2 Overview and Pipeline: Mission 1,000, the period's counts, what needs the manager, and
// prospects by stage with what the customers won did next. AT-2, AT-13, AT-17.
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

const overviewRoute = await import('@/app/api/sales/overview/route');
const pipelineRoute = await import('@/app/api/sales/pipeline/route');
const { buildPayoutReport } = await import('@/lib/rep-payouts');
const { periodDays } = await import('@/lib/sales-overview');

const ADA = '11111111-1111-4111-8111-111111111111';
const BO = '22222222-2222-4222-8222-222222222222';
const BAG = '5b000000-0000-4000-8000-000000000001';
const NOW = '2026-12-23T18:00:00Z'; // Wednesday

const customer = (id: string, rep_code: string | null = null) => ({ id, role: 'customer', full_name: `Customer ${id}`, rep_code, rep_code_at: rep_code ? '2026-10-01T12:00:00Z' : null });
const order = (id: string, customer_id: string, over = {}) => ({
  id, customer_id, status: 'booked', payment_status: 'pending', rep_code: null, prospect_id: null, pickup_date: '2026-12-22', created_at: '2026-12-22T15:00:00Z', ...over,
});
const DONE = { status: 'delivered', payment_status: 'charged' };
const prospect = (id: string, over = {}) => ({ id, owner_id: ADA, full_name: `Prospect ${id}`, stage: 'new', phone: '+12145550100', email: null, street: null, home_key: null, is_test: false, merged_at: null, duplicate_of: null, created_at: '2026-12-22T15:00:00Z', ...over });
const visit = (n: number, over = {}) => ({ id: `v${n}`, associate_id: ADA, outcome: 'not_home', is_test: false, recorded_at: '2026-12-22T16:00:00Z', ...over });

const get = (route: { GET: (r: Request) => Promise<Response> }, path = '') => route.GET(new Request(`https://x.test/api${path}`));
const overview = async (period = 'week') => (await get(overviewRoute, `?period=${period}`)).json();
const pipeline = async () => (await get(pipelineRoute)).json();
const stage = async (key: string) => (await pipeline()).stages.find((s: { key: string }) => s.key === key).count;

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  Object.assign(who, { role: 'sales_manager', id: 'mia' });
  Object.assign(sw, { open: true, mode: 'on', testers: [] });
  const rep = (code: string, login: string) => ({ code, rep_name: code, kind: 'field', territory_id: 'P1', active: true, login_customer_id: login, login_linked_at: '2026-10-01T12:00:00Z' });
  db = fakeDb({
    app_settings: [], customers: [{ id: ADA, role: 'rep', full_name: 'Ada Obi', rep_code: null }, { id: BO, role: 'rep', full_name: 'Bo Chen', rep_code: null }],
    reps: [rep('1D-W1-AO', ADA), rep('1D-W1-BC', BO)], sales_materials: [{ id: BAG, name: 'Starter bag', active: true }],
  });
  for (const t of ['orders', 'prospects', 'sales_visits', 'rep_conversions', 'rep_write_offs', 'sales_assignments', 'follow_ups', 'consent_records', 'contact_suppressions', 'material_stock', 'order_events', 'routine_memberships']) db.tables[t] = [];
  db.tables.territories = [{ id: 'P1', name: 'Plano One' }, { id: 'P2', name: 'Plano Two' }, { id: 'P3', name: 'Quiet' }];
});
afterEach(() => vi.useRealTimers());

describe.each([['overview', overviewRoute], ['pipeline', pipelineRoute]] as const)('who can open the %s', (_n, route) => {
  it('is for managers and the owner, and closed with the switch', async () => {
    for (const role of ['rep', 'driver', 'intake_staff', 'customer']) {
      who.role = role;
      expect((await get(route)).status).toBe(403);
    }
    who.role = 'admin';
    expect((await get(route)).status).toBe(200);
    sw.open = false;
    expect((await get(route)).status).toBe(404);
  });
});

describe('Mission 1,000', () => {
  it('counts each customer once, from any source, when an order is delivered and paid', async () => {
    db.tables.orders.push(
      order('o1', 'c1', DONE), order('o2', 'c1', DONE), // the same customer twice
      order('o3', 'c2', { ...DONE, rep_code: '1D-W1-AO' }),
      order('o4', 'c3', { status: 'in_cleaning', payment_status: 'charged' }),
      order('o5', 'c4', { status: 'delivered', payment_status: 'failed' }),
      order('o6', 'c5', { status: 'delivered', payment_status: 'refunded' }),
      order('o7', 'c6', DONE), // chargeback lost
      order('o8', 'c7', DONE) // chargeback won
    );
    const dispute = (id: string, order_id: string, state: string) => ({ id, order_id, triggered_by: 'Square Dispute Gateway', note: `CARD DISPUTE: Square Dispute d (${state}). Respond` });
    db.tables.order_events.push(dispute('e1', 'o7', 'LOST'), dispute('e2', 'o8', 'WON'));
    expect((await overview()).mission).toEqual({ count: 3, target: 1000 });
  });

  it('counts past 1,000 rows', async () => {
    for (let i = 0; i < 1300; i++) db.tables.orders.push(order(`o${String(i).padStart(5, '0')}`, `c${i}`, DONE));
    expect((await overview()).mission.count).toBe(1300);
  });
});

describe('the period', () => {
  it('is today, the payout week, or the calendar month, in Dallas', () => {
    expect(periodDays('today', '2026-12-23')).toEqual({ from: '2026-12-23', to: '2026-12-23' });
    expect(periodDays('week', '2026-12-27')).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(periodDays('month', '2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodDays('month', '2027-02-01')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });

  it('counts doors, prospects and bookings in it', async () => {
    db.tables.sales_visits.push(visit(1), visit(2, { recorded_at: '2026-12-23T16:00:00Z' }), visit(3, { recorded_at: '2026-12-05T16:00:00Z' }), visit(4, { recorded_at: '2026-11-30T16:00:00Z' }));
    db.tables.prospects.push(prospect('p1'), prospect('p2', { merged_at: NOW }));
    db.tables.customers.push(customer('c1', '1D-W1-AO'), customer('c2', '1D-W1-AO'));
    db.tables.orders.push(order('o1', 'c1'), order('o2', 'c2', { created_at: '2026-12-05T15:00:00Z' }));
    expect((await overview('today')).totals).toMatchObject({ doors: 1, prospects: 0, bookings: 0 });
    expect((await overview('week')).totals).toMatchObject({ doors: 2, prospects: 1, bookings: 1 });
    expect((await overview('month')).totals).toMatchObject({ doors: 3, prospects: 1, bookings: 2 });
  });

  it('gives the payout report’s paid orders for the week', async () => {
    const conv = (n: number, over = {}) => ({ id: `x${n}`, order_id: `o${n}`, customer_id: `c${n}`, rep_code: '1D-W1-AO', rep_kind: 'field', territory_id: 'P1', captured_at: '2026-12-22T20:00:00Z', refunded_at: null, charged_back_at: null, ...over });
    db.tables.rep_conversions.push(
      conv(1), conv(2, { refunded_at: '2026-12-23T12:00:00Z' }), // refunded the same week: drops off
      conv(3, { charged_back_at: '2026-12-23T12:00:00Z' }), conv(4, { captured_at: '2026-12-15T20:00:00Z' }), conv(5, { rep_code: '1D-W1-BC' })
    );
    const payout = await buildPayoutReport(db as never, '2026-12-21');
    expect((await overview()).totals.paid).toBe(payout.rows.reduce((n, r) => n + r.verified, 0));
    expect((await overview()).totals.paid).toBe(2);
  });

  it('goes by the kind each code has now, like the payout report, and by the Dallas day', async () => {
    db.tables.reps.push({ code: '9D-W1-AO', rep_name: 'Ada', kind: 'driver', territory_id: 'P1', active: true, login_customer_id: ADA, login_linked_at: '2026-10-01T12:00:00Z' });
    const conv = (n: number, rep_code: string, captured_at: string, rep_kind = 'field') => ({ id: `x${n}`, order_id: `o${n}`, customer_id: `c${n}`, rep_code, rep_kind, territory_id: 'P1', captured_at, refunded_at: null, charged_back_at: null });
    db.tables.rep_conversions.push(
      conv(1, '1D-W1-AO', '2026-12-22T20:00:00Z'), conv(2, '9D-W1-AO', '2026-12-22T20:00:00Z', 'driver'),
      conv(3, '9D-W1-AO', '2026-12-22T20:00:00Z'), // recorded while the code was still a field code
      conv(4, '1D-W1-AO', '2026-12-21T05:30:00Z') // Sunday 11:30 PM in Dallas: last week
    );
    const { totals, associates } = await overview();
    const payout = await buildPayoutReport(db as never, '2026-12-21');
    expect(totals.paid).toBe(1);
    expect(totals.paid).toBe(payout.rows.reduce((n, r) => n + r.verified, 0));
    expect(associates.find((a: { person: string }) => a.person === ADA).paid).toBe(1);
  });

  it('takes days from Dallas, not UTC', async () => {
    vi.setSystemTime(new Date('2027-01-01T03:00:00Z')); // still Dec 31, 9 PM in Dallas
    db.tables.sales_visits.push(
      visit(1, { recorded_at: '2027-01-01T02:30:00Z' }), visit(2, { recorded_at: '2026-12-31T05:30:00Z' }), // Dec 31; Dec 30
      visit(3, { recorded_at: '2026-12-01T05:30:00Z' }) // Nov 30, 11:30 PM
    );
    db.tables.customers.push(customer('c1', '1D-W1-AO'), customer('c2', '1D-W1-AO'));
    db.tables.orders.push(order('o1', 'c1', { created_at: '2027-01-01T02:30:00Z' }), order('o2', 'c2', { created_at: '2026-12-31T05:30:00Z' }));
    expect(await overview('today')).toMatchObject({ today: '2026-12-31', tomorrow: '2027-01-01', totals: { doors: 1, bookings: 1 } });
    expect(await overview('month')).toMatchObject({ to: '2026-12-31', totals: { doors: 2, bookings: 2 } });
  });

  it('leaves field-test records out once the tools are on', async () => {
    db.tables.sales_visits.push(visit(1, { is_test: true }), visit(2));
    db.tables.prospects.push(prospect('p1', { is_test: true, stage: 'contacted' }), prospect('p2', { stage: 'contacted' }));
    expect((await overview()).totals).toMatchObject({ doors: 1, prospects: 1 });
    expect(await stage('contacted')).toBe(1);
    expect((await pipeline()).testLeftOut).toBe(1);
    Object.assign(sw, { mode: 'field_test', testers: [ADA] });
    expect((await overview()).totals).toMatchObject({ doors: 2, prospects: 2 });
    expect(await stage('contacted')).toBe(2);
  });
});

describe('Needs you', () => {
  it('is empty when there’s nothing to do', async () => {
    db.tables.sales_assignments.push({ id: 'a1', associate_id: ADA, assignment_date: '2026-12-24' }, { id: 'a2', associate_id: BO, assignment_date: '2026-12-24' });
    for (const associate_id of [ADA, BO]) db.tables.material_stock.push({ associate_id, material_id: BAG, given: 20, handed_out: 4, returned: 0 });
    expect((await overview()).needs).toEqual({ duplicates: 0, overdue: 0, stock: [], unplanned: [] });
  });

  it('lists duplicates, overdue follow-ups, low stock and who has no plan tomorrow', async () => {
    db.tables.prospects.push(prospect('p1'), prospect('p2', { duplicate_of: 'p1' }), prospect('p3', { duplicate_of: 'p1', merged_at: NOW }));
    db.tables.consent_records.push({ id: 'k1', prospect_id: 'p1', channel: 'phone', granted: true, created_at: '2026-12-01T12:00:00Z' });
    const due = (id: string, due_at: string) => ({ id, prospect_id: 'p1', owner_id: ADA, channel: 'phone', status: 'open', due_at });
    db.tables.follow_ups.push(due('f1', '2026-12-22T15:00:00Z'), due('f2', '2026-12-23T15:00:00Z')); // the second is due today, not overdue
    db.tables.material_stock.push(
      { associate_id: ADA, material_id: BAG, given: 20, handed_out: 17, returned: 0 }, { associate_id: BO, material_id: BAG, given: 2, handed_out: 3, returned: 0 },
      { associate_id: 'someone-who-left', material_id: BAG, given: 1, handed_out: 0, returned: 0 }
    );
    db.tables.sales_assignments.push({ id: 'a1', associate_id: ADA, assignment_date: '2026-12-24' });
    const { needs, totals } = await overview();
    expect(needs).toEqual({
      duplicates: 1, overdue: 1, unplanned: ['Bo Chen'],
      stock: [{ name: 'Bo Chen', item: 'Starter bag', on_hand: -1, flag: 'off' }, { name: 'Ada Obi', item: 'Starter bag', on_hand: 3, flag: 'low' }],
    });
    expect(totals.overdue).toBe(1);
  });
});

it('only reads: nothing changes, even a follow-up that can never be used', async () => {
  db.tables.prospects.push(prospect('p1', { stage: 'do_not_contact' }), prospect('p2', { merged_at: NOW }));
  for (const p of ['p1', 'p2']) db.tables.follow_ups.push({ id: `f-${p}`, prospect_id: p, owner_id: ADA, channel: 'phone', status: 'open', due_at: '2026-12-20T15:00:00Z' });
  const before = JSON.stringify(db.tables);
  expect((await overview()).needs.overdue).toBe(0);
  await pipeline();
  expect(JSON.stringify(db.tables)).toBe(before);
});

it('shows each working territory with its Starting XI count, the fullest first', async () => {
  const conv = (id: string, territory: string, over: Record<string, unknown> = {}) => ({ id, customer_id: `c-${id}`, order_id: `o-${id}`, rep_code: '1D-W1-AO', rep_kind: 'field', territory_id: territory, captured_at: '2026-11-03T15:00:00Z', refunded_at: null, charged_back_at: null, ...over });
  db.tables.rep_conversions.push(
    conv('a', 'P2'), conv('b', 'P2'), conv('c', 'P1'),
    conv('d', 'P2', { refunded_at: '2026-11-04T15:00:00Z' }), // refunded the same week: dropped
    conv('e', 'P2', { rep_kind: 'driver' }), // a driver's referral card is no Starting XI
  );
  // P1 has active field codes and one order; P2 has orders only; P3 has neither and is left out
  expect((await overview()).territories).toEqual([
    { id: 'P2', name: 'Plano Two', count: 2, target: 11 },
    { id: 'P1', name: 'Plano One', count: 1, target: 11 },
  ]);
});

it('never counts a territory past its eleven', async () => {
  for (let i = 0; i < 14; i += 1) db.tables.rep_conversions.push({ id: `k${String(i).padStart(2, '0')}`, customer_id: `c${i}`, order_id: `o${i}`, rep_code: '1D-W1-AO', rep_kind: 'field', territory_id: 'P1', captured_at: `2026-11-${String(i + 1).padStart(2, '0')}T15:00:00Z`, refunded_at: null, charged_back_at: null });
  expect((await overview()).territories).toEqual([{ id: 'P1', name: 'Plano One', count: 11, target: 11 }]);
});

it('returns no money, payment detail or customer', async () => {
  db.tables.customers.push({ ...customer('c1', '1D-W1-AO'), full_name: 'Sam Hill', phone: '+12145550177' });
  db.tables.orders.push(order('o1', 'c1', { ...DONE, total: 88.42, payment_id: 'sq_1', order_number: 'FE-1234' }));
  const text = JSON.stringify([await overview(), await pipeline()]);
  for (const secret of ['88.42', 'sq_1', 'FE-1234', 'Sam', '5550177']) expect(text).not.toContain(secret);
});

it('flags an associate who was never given a starter bag', async () => {
  expect((await overview()).needs.stock).toEqual([
    { name: 'Ada Obi', item: 'Starter bag', on_hand: 0, flag: 'low' }, { name: 'Bo Chen', item: 'Starter bag', on_hand: 0, flag: 'low' },
  ]);
});

describe('Pipeline', () => {
  it('leaves test bookings out once on, and refunded or charged-back orders out of paid', async () => {
    db.tables.prospects.push(prospect('p1', { is_test: true, stage: 'booked' }));
    for (const c of ['c1', 'c2', 'c3']) db.tables.customers.push(customer(c, '1D-W1-AO'));
    db.tables.orders.push(
      order('o1', 'c1', { ...DONE, prospect_id: 'p1' }), order('o2', 'c2', { status: 'delivered', payment_status: 'refunded' }), order('o3', 'c3', DONE)
    );
    db.tables.order_events.push({ id: 'e1', order_id: 'o3', triggered_by: 'Square Dispute Gateway', note: 'Square Dispute d (LOST)' });
    expect(await pipeline()).toMatchObject({ testLeftOut: 2, next: { won: 2, paid: 0 } });
    expect((await overview()).totals.bookings).toBe(2);
    Object.assign(sw, { mode: 'field_test', testers: [ADA] });
    expect((await pipeline()).next).toMatchObject({ won: 3, paid: 1 });
  });

  it('counts a second order from the field sale, not from an earlier order', async () => {
    db.tables.prospects.push(prospect('p1'));
    db.tables.orders.push(order('o1', 'c1', { pickup_date: '2026-12-15', created_at: '2026-12-14T15:00:00Z' }), order('o2', 'c1', { prospect_id: 'p1' }));
    expect((await pipeline()).next).toMatchObject({ won: 1, second: 0, stillOpen: 1 });
  });

  it('counts prospects by stage, past 1,000 and without merged or erased ones', async () => {
    for (let i = 0; i < 1100; i++) db.tables.prospects.push(prospect(`p${String(i).padStart(5, '0')}`));
    db.tables.prospects.push(prospect('q1', { stage: 'booked' }), prospect('q2', { merged_at: NOW }), prospect('q3', { full_name: 'Deleted person', phone: null, erased_at: NOW }));
    expect(await stage('new')).toBe(1100);
    expect(await stage('booked')).toBe(1);
  });

  it('follows the customers won: first order paid, a second within 21 days, and Routine', async () => {
    db.tables.prospects.push(prospect('p1', { stage: 'booked' }));
    db.tables.customers.push(customer('c1', '1D-W1-AO'), customer('c2', '1D-W1-AO'), customer('c3', '1D-W1-AO'), customer('c4', '1D-W1-AO'), customer('c5'));
    db.tables.orders.push(
      // Won from a link, delivered and paid, back within 21 days
      order('o1', 'c1', { ...DONE, prospect_id: 'p1', pickup_date: '2026-11-02', created_at: '2026-11-01T15:00:00Z' }), order('o2', 'c1', { pickup_date: '2026-11-20', created_at: '2026-11-19T15:00:00Z' }),
      // Back too late
      order('o3', 'c2', { ...DONE, pickup_date: '2026-11-02', created_at: '2026-11-01T15:00:00Z' }), order('o4', 'c2', { pickup_date: '2026-11-24', created_at: '2026-11-23T15:00:00Z' }),
      order('o5', 'c3'), // still has time
      order('o6', 'c4', { status: 'cancelled' }), // never won
      order('o7', 'c5', DONE), order('o8', 'c5', DONE) // not from field sales
    );
    const member = (id: string, customer_id: string, status: string) => ({ id, customer_id, status });
    db.tables.routine_memberships.push(member('m1', 'c1', 'active'), member('m2', 'c2', 'cancelled'), member('m3', 'c5', 'active'));
    expect((await pipeline()).next).toEqual({ won: 3, fromProspect: 1, paid: 2, second: 1, stillOpen: 1, routine: 1 });
  });
});
