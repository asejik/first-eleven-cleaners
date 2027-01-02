import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Client 2026-10-14, the weekly payout report: "Rep gets $10 for every verified first order
// on their code, plus $25 for each of the first 11 in that territory (Starting XI).
// 'Verified' means captured, not booked. If the order is fully refunded in the same payout
// week, it drops off." Drivers' referral cards: "$5 per conversion, no Starting XI bonus."
// "Payout week is Monday to Sunday. Report ready Monday morning."
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
let idSeq = 0;
const nextId = () => `00000000-0000-4000-8000-${String(++idSeq).padStart(12, '0')}`;

function table(name: string) {
  type Filter = (r: Row) => boolean;
  const filters: Filter[] = [];
  let op: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  let values: Row = {};
  let head = false;
  let conflict: string | null = null;
  let limit = Infinity;
  let offset = 0;
  let sortBy: string | null = null;
  let keepExisting = false;
  const rows = () => (db[name] ||= []);
  const matching = () => {
    const hit = rows().filter((r) => filters.every((f) => f(r)));
    if (sortBy) hit.sort((a, b) => String(a[sortBy!]).localeCompare(String(b[sortBy!])));
    // Like the API: at most 1,000 rows per request, whatever .limit() asks for
    return hit.slice(offset, offset + Math.min(limit, 1000));
  };
  const unique: Record<string, string[]> = { referral_codes: ['customer_id', 'code'], customer_credits: [] };
  const uniquePairs: Record<string, string[]> = { rep_write_offs: ['rep_code', 'week'] };
  const run = (): { data: unknown; error: unknown; count?: number } => {
    if (op === 'insert') {
      for (const key of unique[name] || []) if (rows().some((r) => r[key] === values[key])) return { data: null, error: { code: '23505' } };
      const pair = uniquePairs[name];
      if (pair && rows().some((r) => pair.every((k) => r[k] === values[k]))) return { data: null, error: { code: '23505' } };
      if (name === 'customer_credits' && values.reason === 'referral_reward' && rows().some((r) => r.reason === 'referral_reward' && r.referral_id === values.referral_id)) {
        return { data: null, error: { code: '23505' } };
      }
      if (name === 'customer_credits' && values.reason === 'used' && rows().some((r) => r.reason === 'used' && r.order_id === values.order_id)) {
        return { data: null, error: { code: '23505' } };
      }
      const row = { id: nextId(), ...values };
      rows().push(row);
      return { data: row, error: null };
    }
    if (op === 'upsert') {
      const hit = conflict ? rows().find((r) => r[conflict!] === values[conflict!]) : undefined;
      if (!hit) rows().push({ id: nextId(), ...values });
      else if (!keepExisting) Object.assign(hit, values);
      return { data: null, error: null };
    }
    if (op === 'update') {
      const hit = matching();
      hit.forEach((r) => Object.assign(r, values));
      return { data: hit, error: null };
    }
    return head ? { data: null, count: matching().length, error: null } : { data: matching(), error: null };
  };
  const b: Record<string, unknown> = {
    select: (_c?: string, opts?: { head?: boolean }) => ((head = Boolean(opts?.head)), b),
    insert: (v: Row) => ((op = 'insert'), (values = v), b),
    update: (v: Row) => ((op = 'update'), (values = v), b),
    upsert: (v: Row, opts?: { onConflict?: string; ignoreDuplicates?: boolean }) => ((op = 'upsert'), (values = v), (conflict = opts?.onConflict ?? null), (keepExisting = Boolean(opts?.ignoreDuplicates)), b),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
    ilike: (c: string, v: string) => (filters.push((r) => String(r[c]).toLowerCase() === v.toLowerCase()), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
    not: () => b,
    gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
    lt: (c: string, v: string) => (filters.push((r) => String(r[c]) < v), b),
    lte: (c: string, v: string) => (filters.push((r) => String(r[c]) <= v), b),
    order: (c: string) => ((sortBy = c), b),
    limit: (n: number) => ((limit = n), b),
    range: (a: number, z: number) => ((offset = a), (limit = z - a + 1), b),
    single: async () => {
      const r = run();
      return { ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data };
    },
    maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
    then: (resolve: (r: unknown) => unknown) => Promise.resolve(run()).then(resolve),
  };
  return b;
}
const admin = {
  from: table,
  rpc: async (fn: string, args: Row) => {
    if (fn !== 'create_booking') return { data: null, error: null };
    const order: Row = { id: nextId(), status: 'booked', ...((args.p as Row).order as Row) };
    (db.orders ||= []).push(order);
    return { data: { ok: true, replay: false, order: { id: order.id, order_number: order.order_number, total: order.total, status: 'booked', customer_id: order.customer_id } }, error: null };
  },
  auth: { admin: { createUser: async () => ({ data: {}, error: null }) } },
};
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => admin }));
const signedInAuthId: string | null = null;
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedInAuthId ? { id: signedInAuthId } : null } }) } }),
}));
vi.mock('@/lib/rate-limiter', () => ({ checkRateLimitAsync: async () => ({ allowed: true, remaining: 9 }), getClientIp: () => '127.0.0.1' }));
vi.mock('@/lib/messaging', () => ({ messagingService: { dispatchStageNotification: async () => ({ success: true }) } }));
const contact = vi.fn(async () => ({ ok: true }));
vi.mock('@/lib/messaging/contact', () => ({ sendContactMessage: (...a: unknown[]) => contact(...(a as [])), sendSms: async () => ({ ok: true }) }));
const alertSpy = vi.fn();
vi.mock('@/lib/error-reporting', async (original) => ({
  ...(await original<typeof import('@/lib/error-reporting')>()),
  reportError: (...a: unknown[]) => alertSpy(...a),
}));


import {
  payoutWeekOf,
  lastClosedWeek,
  refundedLater,
  REFUND_TAKE_BACK_FROM,
  recordRepConversion,
  markRepConversionRefunded,
  markRepConversionChargedBack,
  droppedOff,
  startingXi,
  buildPayoutReport,
  payoutReportCsv,
  chargebackOwed,
  writeOffChargebacks,
  type Conversion,
} from '@/lib/rep-payouts';

const supabase = admin as never;

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k];
  db.territories = [{ id: '1D', name: 'Plano', zone_id: 'zone_1' }, { id: '1F', name: 'Richardson', zone_id: 'zone_1' }];
  db.territory_zips = [{ zip: '75024', territory_id: '1D' }, { zip: '75080', territory_id: '1F' }];
  db.reps = [
    { code: '1D-W1-JM', territory_id: '1D', rep_name: 'Jamie M', kind: 'field', active: true },
    { code: '1D-W1-DR', territory_id: '1D', rep_name: 'Dana Driver', kind: 'driver', active: true },
  ];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('The payout week', () => {
  it('runs Monday to Sunday, Dallas time; the report opens on the week just ended', () => {
    expect(payoutWeekOf(new Date('2026-10-19T04:30:00Z'))).toBe('2026-10-12'); // Sunday 11:30 PM Dallas
    expect(payoutWeekOf(new Date('2026-10-19T05:30:00Z'))).toBe('2026-10-19'); // Monday 12:30 AM Dallas
    expect(lastClosedWeek(new Date('2026-10-19T13:00:00Z'))).toBe('2026-10-12'); // Monday morning
  });
});

describe('Verified first orders (captured, not booked)', () => {
  const order = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    customer_id: 'c1',
    status: 'weighed_itemized',
    rep_code: null,
    created_at: '2026-10-14T15:00:00Z',
    address: { zip: '75080' },
    customer: { rep_code: '1D-W1-JM' },
    ...over,
  });

  it('a rep-coded customer\'s first order is recorded when charged, in their address territory', async () => {
    db.orders = [order('o1')];
    await recordRepConversion(supabase, 'o1', new Date('2026-10-15T15:00:00Z'));
    expect(db.rep_conversions).toEqual([
      expect.objectContaining({ customer_id: 'c1', order_id: 'o1', rep_code: '1D-W1-JM', rep_kind: 'field', territory_id: '1F', captured_at: '2026-10-15T15:00:00.000Z' }),
    ]);
    // Charged again (a retry): still one
    await recordRepConversion(supabase, 'o1', new Date('2026-10-16T15:00:00Z'));
    expect(db.rep_conversions).toHaveLength(1);
  });

  it('not a later order, not without a code; a driver\'s code is a card conversion; no territory: the rep\'s', async () => {
    db.orders = [order('first', { created_at: '2026-10-01T15:00:00Z' }), order('o2')];
    await recordRepConversion(supabase, 'o2');
    expect(db.rep_conversions ?? []).toHaveLength(0);

    db.orders = [order('o3', { customer: { rep_code: null } })];
    await recordRepConversion(supabase, 'o3');
    expect(db.rep_conversions ?? []).toHaveLength(0);

    db.orders = [order('o4', { customer_id: 'c4', customer: { rep_code: '1D-W1-DR' }, address: { zip: '99999' } })];
    await recordRepConversion(supabase, 'o4');
    expect(db.rep_conversions).toEqual([expect.objectContaining({ customer_id: 'c4', rep_kind: 'driver', territory_id: '1D' })]);
  });

  it('a full refund is noted; in the same week it drops off, a week later it stays', async () => {
    db.rep_conversions = [{ id: 'x', order_id: 'o1', captured_at: '2026-10-14T15:00:00.000Z', refunded_at: null }];
    await markRepConversionRefunded(supabase, 'o1', new Date('2026-10-17T15:00:00Z'));
    expect(droppedOff(db.rep_conversions[0] as unknown as Conversion)).toBe(true);
    expect(droppedOff({ captured_at: '2026-10-14T15:00:00.000Z', refunded_at: '2026-10-20T15:00:00.000Z' })).toBe(false);
  });
});

describe('Starting XI', () => {
  const conv = (i: number, over: Partial<Conversion> = {}): Conversion => ({
    id: `c${String(i).padStart(2, '0')}`,
    customer_id: `cust${i}`,
    order_id: `o${i}`,
    rep_code: '1D-W1-JM',
    rep_kind: 'field',
    territory_id: '1D',
    captured_at: new Date(Date.UTC(2026, 9, 1, 12) + i * 3600_000).toISOString(),
    refunded_at: null,
    ...over,
  });

  it('the first 11 per territory, numbered; drivers never take a place; one dropped in its week frees its place', () => {
    const list = [
      ...Array.from({ length: 12 }, (_, i) => conv(i + 1)),
      conv(50, { rep_kind: 'driver', captured_at: '2026-09-30T12:00:00.000Z' }),
      conv(60, { territory_id: '1F' }),
    ];
    const xi = startingXi(list);
    expect(xi.get('c01')).toBe(1);
    expect(xi.get('c11')).toBe(11);
    expect(xi.has('c12')).toBe(false);
    expect(xi.has('c50')).toBe(false);
    expect(xi.get('c60')).toBe(1);

    list[0].refunded_at = new Date(Date.parse(list[0].captured_at) + 3600_000).toISOString();
    const again = startingXi(list);
    expect(again.has('c01')).toBe(false);
    expect(again.get('c12')).toBe(11);
  });
});

describe('The weekly report', () => {
  it('$10 per verified first order, $25 per Starting XI, $5 per driver conversion; signups; a total; a CSV', async () => {
    db.rep_conversions = [
      // Before this week: Starting XI #1 and #2 already taken in 1D
      { id: 'a', customer_id: 'p1', order_id: 'q1', rep_code: '1D-W1-JM', rep_kind: 'field', territory_id: '1D', captured_at: '2026-10-06T15:00:00.000Z', refunded_at: null },
      { id: 'b', customer_id: 'p2', order_id: 'q2', rep_code: '1D-W1-JM', rep_kind: 'field', territory_id: '1D', captured_at: '2026-10-07T15:00:00.000Z', refunded_at: null },
      // This week (Oct 12 to 18): two verified (#3 and #4), one refunded the same week
      { id: 'c', customer_id: 'p3', order_id: 'q3', rep_code: '1D-W1-JM', rep_kind: 'field', territory_id: '1D', captured_at: '2026-10-13T15:00:00.000Z', refunded_at: null },
      { id: 'd', customer_id: 'p4', order_id: 'q4', rep_code: '1D-W1-JM', rep_kind: 'field', territory_id: '1D', captured_at: '2026-10-14T15:00:00.000Z', refunded_at: null },
      { id: 'e', customer_id: 'p5', order_id: 'q5', rep_code: '1D-W1-JM', rep_kind: 'field', territory_id: '1D', captured_at: '2026-10-15T15:00:00.000Z', refunded_at: '2026-10-16T15:00:00.000Z' },
      { id: 'f', customer_id: 'p6', order_id: 'q6', rep_code: '1D-W1-DR', rep_kind: 'driver', territory_id: '1D', captured_at: '2026-10-15T15:00:00.000Z', refunded_at: null },
      { id: 'g', customer_id: 'p7', order_id: 'q7', rep_code: '1D-W1-DR', rep_kind: 'driver', territory_id: '1D', captured_at: '2026-10-16T15:00:00.000Z', refunded_at: null },
    ];
    db.customers = [
      { id: 'p3', rep_code: '1D-W1-JM', rep_code_at: '2026-10-12T15:00:00.000Z' },
      { id: 'p8', rep_code: '1D-W1-JM', rep_code_at: '2026-10-17T15:00:00.000Z' },
      { id: 'p9', rep_code: '1D-W1-DR', rep_code_at: '2026-10-01T15:00:00.000Z' },
    ];
    const report = await buildPayoutReport(supabase, '2026-10-12');
    expect(report).toMatchObject({ week: '2026-10-12', weekEnd: '2026-10-18', total: 80 });
    expect(report.rows).toEqual([
      expect.objectContaining({ code: '1D-W1-DR', kind: 'driver', signups: 0, cardConversions: 2, amount: 10 }),
      expect.objectContaining({ code: '1D-W1-JM', kind: 'field', signups: 2, verified: 2, startingXi: [3, 4], amount: 70 }),
    ]);
    const csv = payoutReportCsv(report);
    expect(csv.split('\n')[0]).toBe('Week,Rep code,Rep,Type,Signups,Verified first orders,Starting XI,Referral-card conversions,Chargebacks,Chargebacks lost ($),Earned ($),Adjustment ($),Written off ($),Still to recover ($),Payout ($),Same person as,Refunds taken back,Refunds taken back ($)');
    expect(csv).toContain('2026-10-12 to 2026-10-18,1D-W1-JM,Jamie M,Field rep,2,2,#3 #4,0,0,0.00,70.00,0.00,0.00,0.00,70.00,');
    expect(csv).toContain(',Total,80.00');
  });
});

describe('A lost chargeback (client 2026-12-18)', () => {
  const conv = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    customer_id: `cust-${id}`,
    order_id: `o-${id}`,
    rep_code: '1D-W1-JM',
    rep_kind: 'field',
    territory_id: '1D',
    captured_at: '2026-10-06T15:00:00.000Z',
    refunded_at: null,
    charged_back_at: null,
    ...over,
  });

  it('is noted once, the first time it is lost', async () => {
    db.rep_conversions = [conv('a')];
    await markRepConversionChargedBack(supabase, 'o-a', new Date('2026-10-14T15:00:00Z'));
    await markRepConversionChargedBack(supabase, 'o-a', new Date('2026-10-21T15:00:00Z'));
    expect(db.rep_conversions[0].charged_back_at).toBe('2026-10-14T15:00:00.000Z');
  });

  it('lost in the same week: it drops off and frees its Starting XI place, like a refund', () => {
    expect(droppedOff({ captured_at: '2026-10-06T15:00:00.000Z', refunded_at: null, charged_back_at: '2026-10-09T15:00:00.000Z' })).toBe(true);
    const xi = startingXi([conv('a', { charged_back_at: '2026-10-07T15:00:00.000Z' }), conv('b', { captured_at: '2026-10-08T15:00:00.000Z' })] as Conversion[]);
    expect(xi.has('a')).toBe(false);
    expect(xi.get('b')).toBe(1);
  });

  it("lost in a later week: the paid week doesn't change, the commission comes off the week it's lost", async () => {
    db.rep_conversions = [
      // Paid in the week of Oct 5 as Starting XI #1 ($10 + $25), lost the week of Oct 12
      conv('a', { charged_back_at: '2026-10-14T15:00:00.000Z' }),
      // A driver's card conversion paid Oct 6 ($5), lost Oct 15
      conv('d', { rep_code: '1D-W1-DR', rep_kind: 'driver', charged_back_at: '2026-10-15T15:00:00.000Z' }),
      // A new verified first order on Jamie's code this week: Starting XI #2
      conv('b', { captured_at: '2026-10-13T15:00:00.000Z' }),
    ];
    db.customers = [];
    const paidWeek = await buildPayoutReport(supabase, '2026-10-05');
    expect(paidWeek.rows).toEqual([
      expect.objectContaining({ code: '1D-W1-DR', cardConversions: 1, chargebacks: 0, amount: 5 }),
      expect.objectContaining({ code: '1D-W1-JM', verified: 1, startingXi: [1], chargebacks: 0, amount: 35 }),
    ]);

    const lostWeek = await buildPayoutReport(supabase, '2026-10-12');
    expect(lostWeek.rows).toEqual([
      // Never below $0 (client 2026-12-19): the driver's $5 carries over
      expect.objectContaining({ code: '1D-W1-DR', cardConversions: 0, chargebacks: 1, deduction: 5, earned: 0, adjustment: 0, owedAfter: 5, amount: 0 }),
      expect.objectContaining({ code: '1D-W1-JM', verified: 1, startingXi: [2], chargebacks: 1, deduction: 35, earned: 35, adjustment: 35, owedAfter: 0, amount: 0 }),
    ]);
    expect(lostWeek.total).toBe(0);
    expect(payoutReportCsv(lostWeek)).toContain('2026-10-12 to 2026-10-18,1D-W1-JM,Jamie M,Field rep,0,1,#2,0,1,35.00,35.00,35.00,0.00,0.00');
  });

  it('refunded in its own week and charged back later: never paid, so nothing is taken back', async () => {
    db.rep_conversions = [conv('a', { refunded_at: '2026-10-07T15:00:00.000Z', charged_back_at: '2026-10-14T15:00:00.000Z' })];
    db.customers = [];
    expect((await buildPayoutReport(supabase, '2026-10-12')).rows).toEqual([]);
  });
});

describe('Chargeback carry-over (client 2026-12-19)', () => {
  // "A payout should never show below $0. Take it off their next commissions only, and show it
  // as its own line ... If a rep leaves before it's recovered, just flag it to me."
  const conv = (id: string, captured: string, over: Record<string, unknown> = {}) => ({
    id,
    customer_id: `cust-${id}`,
    order_id: `o-${id}`,
    rep_code: '1D-W1-JM',
    rep_kind: 'field',
    territory_id: '1F',
    captured_at: captured,
    refunded_at: null,
    charged_back_at: null,
    ...over,
  });
  // Starting XI in 1F is already full, so every order here pays the $10 base only
  const fullXi = Array.from({ length: 11 }, (_, i) =>
    conv(`x${i}`, '2026-09-01T15:00:00.000Z', { rep_code: 'OTHER', customer_id: `xc${i}` })
  );

  beforeEach(() => {
    db.customers = [];
  });

  it('a payout never goes below $0: what is still owed carries over and comes off later commissions', async () => {
    db.rep_conversions = [
      ...fullXi,
      // Four orders paid the week of Sep 28 ($40), all four chargebacks lost the week of Oct 5
      ...['a', 'b', 'c', 'd'].map((id) => conv(id, '2026-09-29T15:00:00.000Z', { charged_back_at: '2026-10-07T15:00:00.000Z' })),
      // Week of Oct 5: one new order ($10)
      conv('e', '2026-10-08T15:00:00.000Z'),
      // Week of Oct 12: two new orders ($20)
      conv('f', '2026-10-13T15:00:00.000Z'),
      conv('g', '2026-10-14T15:00:00.000Z'),
      // Week of Oct 19: nothing. Week of Oct 26: three new orders ($30)
      conv('h', '2026-10-27T15:00:00.000Z'),
      conv('i', '2026-10-28T15:00:00.000Z'),
      conv('j', '2026-10-29T15:00:00.000Z'),
    ];
    const week = async (w: string) => (await buildPayoutReport(supabase, w)).rows.find((r) => r.code === '1D-W1-JM');

    expect(await week('2026-09-28')).toMatchObject({ earned: 40, chargebacks: 0, adjustment: 0, owedAfter: 0, amount: 40 });
    // $40 lost, $10 earned: $10 taken back, $0 paid, $30 still to recover
    expect(await week('2026-10-05')).toMatchObject({ earned: 10, chargebacks: 4, deduction: 40, owedBefore: 0, adjustment: 10, owedAfter: 30, amount: 0 });
    // $20 earned, all of it taken back; $10 still to recover
    expect(await week('2026-10-12')).toMatchObject({ earned: 20, chargebacks: 0, owedBefore: 30, adjustment: 20, owedAfter: 10, amount: 0 });
    // Nothing earned: nothing paid, but the rep still shows with what they owe
    expect(await week('2026-10-19')).toMatchObject({ earned: 0, owedBefore: 10, adjustment: 0, owedAfter: 10, amount: 0 });
    // $30 earned: the last $10 comes off, $20 paid, nothing left
    expect(await week('2026-10-26')).toMatchObject({ earned: 30, owedBefore: 10, adjustment: 10, owedAfter: 0, amount: 20 });
    // All settled: the rep drops out of a quiet week again
    expect(await week('2026-11-02')).toBeUndefined();
  });

  it('every row and the total are at least $0; the CSV shows the adjustment as its own line', async () => {
    db.rep_conversions = [
      ...fullXi,
      conv('a', '2026-09-29T15:00:00.000Z', { charged_back_at: '2026-10-07T15:00:00.000Z' }),
      conv('d', '2026-09-29T15:00:00.000Z', { rep_code: '1D-W1-DR', rep_kind: 'driver', charged_back_at: '2026-10-07T15:00:00.000Z' }),
      conv('e', '2026-10-08T15:00:00.000Z', { rep_code: '1D-W1-DR', rep_kind: 'driver' }),
    ];
    const report = await buildPayoutReport(supabase, '2026-10-05');
    for (const r of report.rows) expect(r.amount).toBeGreaterThanOrEqual(0);
    expect(report.total).toBe(0);
    const csv = payoutReportCsv(report);
    // Driver: $5 lost, $5 earned, $5 adjustment, nothing left, $0 paid
    expect(csv).toContain('2026-10-05 to 2026-10-11,1D-W1-DR,Dana Driver,Driver,0,0,0,1,1,5.00,5.00,5.00,0.00,0.00,0.00,');
    // Field rep: $10 lost, nothing earned, $10 still to recover
    expect(csv).toContain('2026-10-05 to 2026-10-11,1D-W1-JM,Jamie M,Field rep,0,0,0,0,1,10.00,0.00,0.00,0.00,10.00,0.00,');
  });

  it('a chargeback lost in the same week still just drops off; nothing carries over', async () => {
    db.rep_conversions = [...fullXi, conv('a', '2026-10-06T15:00:00.000Z', { charged_back_at: '2026-10-08T15:00:00.000Z' }), conv('b', '2026-10-13T15:00:00.000Z')];
    expect((await buildPayoutReport(supabase, '2026-10-05')).rows.find((r) => r.code === '1D-W1-JM')).toBeUndefined();
    expect((await buildPayoutReport(supabase, '2026-10-12')).rows.find((r) => r.code === '1D-W1-JM')).toMatchObject({ earned: 10, adjustment: 0, owedAfter: 0, amount: 10 });
  });

  it('a past week never changes when a chargeback is lost after it', async () => {
    db.rep_conversions = [...fullXi, conv('a', '2026-09-29T15:00:00.000Z', { charged_back_at: '2026-10-21T15:00:00.000Z' }), conv('b', '2026-10-13T15:00:00.000Z')];
    expect((await buildPayoutReport(supabase, '2026-10-12')).rows.find((r) => r.code === '1D-W1-JM')).toMatchObject({ earned: 10, adjustment: 0, amount: 10 });
  });

  it('a rep who left with money still owed is marked, so the owner can write it off', async () => {
    db.reps = [{ code: '1D-W1-JM', territory_id: '1D', rep_name: 'Jamie M', kind: 'field', active: false }];
    db.rep_conversions = [...fullXi, conv('a', '2026-09-29T15:00:00.000Z', { charged_back_at: '2026-10-07T15:00:00.000Z' })];
    const row = (await buildPayoutReport(supabase, '2026-10-12')).rows.find((r) => r.code === '1D-W1-JM');
    expect(row).toMatchObject({ active: false, owedAfter: 10, amount: 0 });
    expect(await chargebackOwed(supabase, '1D-W1-JM', new Date('2026-10-14T15:00:00Z'))).toBe(10);
    expect(await chargebackOwed(supabase, '1D-W1-DR', new Date('2026-10-14T15:00:00Z'))).toBe(0);
  });
});

describe('Chargeback carry-over: a rep who has left, and long histories', () => {
  const conv = (id: string, captured: string, over: Record<string, unknown> = {}) => ({
    id, customer_id: `cust-${id}`, order_id: `o-${id}`, rep_code: '1D-W1-JM', rep_kind: 'driver', territory_id: '1D',
    captured_at: captured, refunded_at: null, charged_back_at: null, ...over,
  });
  beforeEach(() => {
    db.customers = [];
    alertSpy.mockReset();
  });

  it('a chargeback lost after the rep was switched off is flagged to the owner', async () => {
    db.reps = [{ code: '1D-W1-JM', territory_id: '1D', rep_name: 'Jamie M', kind: 'driver', active: false }];
    db.rep_conversions = [conv('a', '2026-09-29T15:00:00.000Z')];
    await markRepConversionChargedBack(supabase, 'o-a', new Date('2026-10-21T15:00:00Z'));
    expect(db.rep_conversions[0].charged_back_at).toBe('2026-10-21T15:00:00.000Z');
    expect(alertSpy).toHaveBeenCalledWith('rep-payouts/left/1D-W1-JM', expect.stringContaining("$5.00 of refunds and chargebacks can't be recovered"), { alert: true });
  });

  it('no flag while the rep is still active: it comes off their next commissions instead', async () => {
    db.rep_conversions = [conv('a', '2026-09-29T15:00:00.000Z', { rep_code: '1D-W1-DR' })];
    await markRepConversionChargedBack(supabase, 'o-a', new Date('2026-10-21T15:00:00Z'));
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('reads the whole history a page at a time, past the 1,000-row limit', async () => {
    db.reps = [{ code: '1D-W1-DR', territory_id: '1D', rep_name: 'Dana Driver', kind: 'driver', active: true }];
    // 1,200 conversions paid the week of Sep 28 ($6,000), all charged back the week of Oct 5
    db.rep_conversions = Array.from({ length: 1200 }, (_, i) =>
      conv(`c${String(i).padStart(4, '0')}`, '2026-09-29T15:00:00.000Z', { rep_code: '1D-W1-DR', charged_back_at: '2026-10-07T15:00:00.000Z' })
    );
    const row = (await buildPayoutReport(supabase, '2026-10-05')).rows[0];
    expect(row).toMatchObject({ chargebacks: 1200, deduction: 6000, owedAfter: 6000, amount: 0 });
  });
});

describe('Chargebacks follow the person, and the owner can write them off (client 2026-12-20)', () => {
  // "Yes, add the 'Written off' button. Keep the write-off in the history and the CSV so my
  // records still show it." "Yes, either code. It follows the person, not the code."
  const conv = (id: string, captured: string, over: Record<string, unknown> = {}) => ({
    id, customer_id: `cust-${id}`, order_id: `o-${id}`, rep_code: '1D-W1-JM', rep_kind: 'driver', territory_id: '1D',
    captured_at: captured, refunded_at: null, charged_back_at: null, ...over,
  });
  // Both of Jamie's codes linked to one login since well before these weeks
  const LINKED = '2026-09-01T15:00:00.000Z';
  const jamie = (active: { field?: boolean; card?: boolean } = {}, linkedAt: string | null = LINKED) => [
    { code: '1D-W1-JM', territory_id: '1D', rep_name: 'Jamie M', kind: 'driver', active: active.field ?? true, login_customer_id: 'login-jamie', login_linked_at: linkedAt },
    { code: '1D-W1-JC', territory_id: '1D', rep_name: 'Jamie M (card)', kind: 'driver', active: active.card ?? true, login_customer_id: 'login-jamie', login_linked_at: linkedAt },
    { code: '1D-W1-DR', territory_id: '1D', rep_name: 'Dana Driver', kind: 'driver', active: true },
  ];
  const row = async (w: string, code: string) => (await buildPayoutReport(supabase, w)).rows.find((r) => r.code === code);
  beforeEach(() => {
    db.customers = [];
    db.rep_write_offs = [];
    alertSpy.mockReset();
  });
  const twoLost = () => [
    // Two $5 orders on JM in the week of Sep 28, both lost the week of Oct 5
    conv('a', '2026-09-29T15:00:00.000Z', { charged_back_at: '2026-10-07T15:00:00.000Z' }),
    conv('b', '2026-09-29T15:00:00.000Z', { charged_back_at: '2026-10-07T15:00:00.000Z' }),
    // Week of Oct 5: JM earns $5, JC (same person) $10, Dana $5
    conv('c', '2026-10-08T15:00:00.000Z'),
    conv('d', '2026-10-08T15:00:00.000Z', { rep_code: '1D-W1-JC' }),
    conv('e', '2026-10-08T15:00:00.000Z', { rep_code: '1D-W1-JC' }),
    conv('f', '2026-10-08T15:00:00.000Z', { rep_code: '1D-W1-DR' }),
  ];

  it("a chargeback on one code comes off the same person's other code, never anyone else's", async () => {
    db.reps = jamie();
    db.rep_conversions = twoLost();
    // $10 lost on JM: $5 from JM's own commission, the other $5 from JC
    expect(await row('2026-10-05', '1D-W1-JM')).toMatchObject({ earned: 5, deduction: 10, adjustment: 5, forOtherCodes: 0, owedAfter: 0, amount: 0, otherCodes: ['1D-W1-JC'] });
    expect(await row('2026-10-05', '1D-W1-JC')).toMatchObject({ earned: 10, adjustment: 5, forOtherCodes: 5, owedAfter: 0, amount: 5, otherCodes: ['1D-W1-JM'] });
    // Dana is someone else: untouched
    expect(await row('2026-10-05', '1D-W1-DR')).toMatchObject({ earned: 5, adjustment: 0, amount: 5, otherCodes: [] });
  });

  it('linking codes never changes a week before the link: sharing starts the week they were linked', async () => {
    db.rep_conversions = twoLost();
    db.reps = jamie({}, null);
    const before = await row('2026-10-05', '1D-W1-JC');
    expect(before).toMatchObject({ adjustment: 0, amount: 10 });
    // Linked in the week of Oct 12: the week of Oct 5 is unchanged, JM's $5 comes off JC from Oct 12
    db.reps = jamie({}, '2026-10-14T15:00:00.000Z');
    expect(await row('2026-10-05', '1D-W1-JC')).toMatchObject({ adjustment: 0, amount: 10 });
    expect(await row('2026-10-05', '1D-W1-JM')).toMatchObject({ owedAfter: 5 });
    db.rep_conversions.push(conv('g', '2026-10-13T15:00:00.000Z', { rep_code: '1D-W1-JC' }));
    expect(await row('2026-10-12', '1D-W1-JC')).toMatchObject({ earned: 5, adjustment: 5, forOtherCodes: 5, amount: 0 });
  });

  it('switching one code off keeps recovering it from the other code, with no alert', async () => {
    db.reps = jamie({ field: false });
    db.rep_conversions = [conv('a', '2026-09-29T15:00:00.000Z'), conv('g', '2026-10-22T15:00:00.000Z', { rep_code: '1D-W1-JC' })];
    await markRepConversionChargedBack(supabase, 'o-a', new Date('2026-10-14T15:00:00Z'));
    expect(alertSpy).not.toHaveBeenCalled();
    expect(await row('2026-10-12', '1D-W1-JM')).toMatchObject({ owedAfter: 5, personActive: true });
    expect(await row('2026-10-19', '1D-W1-JC')).toMatchObject({ earned: 5, adjustment: 5, forOtherCodes: 5, amount: 0 });
    expect(await row('2026-10-19', '1D-W1-JM')).toMatchObject({ owedAfter: 0 });
  });

  it('once every code of the person is off, a lost chargeback is flagged with what the person owes', async () => {
    db.reps = jamie({ field: false, card: false });
    db.rep_conversions = [conv('a', '2026-09-29T15:00:00.000Z')];
    await markRepConversionChargedBack(supabase, 'o-a', new Date('2026-10-14T15:00:00Z'));
    expect(alertSpy).toHaveBeenCalledWith('rep-payouts/left/1D-W1-JM', expect.stringContaining('$5.00'), { alert: true });
  });

  it('"Written off": only once the person has left, always in the current week, for what is owed now; kept in the history and the CSV', async () => {
    db.reps = jamie({ field: false });
    db.rep_conversions = [conv('a', '2026-09-29T15:00:00.000Z', { charged_back_at: '2026-10-07T15:00:00.000Z' })];
    const now = new Date('2026-10-21T15:00:00Z'); // week of Oct 19
    // The card code is still active: its next commissions recover it
    expect(await writeOffChargebacks(supabase, '1D-W1-JM', 'owner', null, now)).toEqual({ ok: false, reason: 'still_active' });
    db.reps = jamie({ field: false, card: false });
    expect(await writeOffChargebacks(supabase, '1D-W1-JC', 'owner', null, now)).toEqual({ ok: false, reason: 'nothing_owed' });
    expect(await writeOffChargebacks(supabase, '1D-W1-JM', 'owner', 'Left in October', now)).toEqual({ ok: true, amount: 5, week: '2026-10-19' });
    expect(db.rep_write_offs).toEqual([expect.objectContaining({ rep_code: '1D-W1-JM', week: '2026-10-19', amount: 5, note: 'Left in October', written_off_by: 'owner' })]);
    // Paid weeks don't change: the week of Oct 5 still shows $5 to recover
    expect(await row('2026-10-05', '1D-W1-JM')).toMatchObject({ owedAfter: 5, writtenOff: 0 });
    // The week it was written off shows it, and the CSV has its own column
    const report = await buildPayoutReport(supabase, '2026-10-19');
    expect(report.rows.find((r) => r.code === '1D-W1-JM')).toMatchObject({ owedBefore: 5, writtenOff: 5, owedAfter: 0, amount: 0 });
    const csv = payoutReportCsv(report);
    expect(csv.split('\n')[0]).toContain('Adjustment ($),Written off ($),Still to recover ($),Payout ($),Same person as');
    expect(csv).toContain('1D-W1-JM,Jamie M,Driver,0,0,0,0,0,0.00,0.00,0.00,5.00,0.00,0.00,1D-W1-JC');
    // Twice in the same week: refused; later weeks: nothing left, so it no longer shows
    expect(await writeOffChargebacks(supabase, '1D-W1-JM', 'owner', null, now)).toEqual({ ok: false, reason: 'nothing_owed' });
    expect(await row('2026-10-26', '1D-W1-JM')).toBeUndefined();
    expect(await chargebackOwed(supabase, '1D-W1-JC', now)).toBe(0);
  });

  it('a second write-off for the same code and week is refused by the database', async () => {
    db.reps = jamie({ field: false, card: false });
    db.rep_conversions = [conv('a', '2026-09-29T15:00:00.000Z', { charged_back_at: '2026-10-07T15:00:00.000Z' })];
    // Part of it was already written off this week (another tab): still something owed, but refused
    db.rep_write_offs = [{ id: 'w1', rep_code: '1D-W1-JM', week: '2026-10-19', amount: 1 }];
    expect(await row('2026-10-19', '1D-W1-JM')).toMatchObject({ writtenOff: 1, owedAfter: 4 });
    expect(await writeOffChargebacks(supabase, '1D-W1-JM', 'owner', null, new Date('2026-10-21T15:00:00Z'))).toEqual({ ok: false, reason: 'already' });
    expect(db.rep_write_offs).toHaveLength(1);
  });
});

describe('A first order refunded in full in a later week (client 2027-01-03)', () => {
  // "If a first order is refunded in full after the $10 was paid, take it off that associate's
  // next commission payout, and show it as a line on My earnings so they can see why."
  const conv = (id: string, captured: string, over: Record<string, unknown> = {}) => ({
    id,
    customer_id: `cust-${id}`,
    order_id: `o-${id}`,
    rep_code: '1D-W1-JM',
    rep_kind: 'field',
    territory_id: '1F',
    captured_at: captured,
    refunded_at: null,
    charged_back_at: null,
    ...over,
  });
  // Starting XI in 1F is already full, so an order here pays the $10 base only
  const fullXi = Array.from({ length: 11 }, (_, i) => conv(`x${i}`, '2026-09-01T15:00:00.000Z', { rep_code: 'OTHER', customer_id: `xc${i}` }));
  const week = async (w: string, code = '1D-W1-JM') => (await buildPayoutReport(supabase, w)).rows.find((r) => r.code === code);

  beforeEach(() => {
    db.customers = [];
  });

  it('starts with the payout week of Jan 4, 2027', () => {
    expect(REFUND_TAKE_BACK_FROM).toBe('2027-01-04');
    expect(payoutWeekOf(new Date('2027-01-04T15:00:00Z'))).toBe(REFUND_TAKE_BACK_FROM);
  });

  it('takes the $10 off the week of the refund, and shows it as its own figure', async () => {
    db.rep_conversions = [
      ...fullXi,
      conv('a', '2027-01-05T15:00:00.000Z', { refunded_at: '2027-01-13T15:00:00.000Z' }),
      conv('b', '2027-01-12T15:00:00.000Z'),
      conv('c', '2027-01-14T15:00:00.000Z'),
    ];
    // The week it was paid keeps its $10
    expect(await week('2027-01-04')).toMatchObject({ earned: 10, refunds: 0, adjustment: 0, amount: 10 });
    // The week of the refund: $20 earned, $10 taken back
    expect(await week('2027-01-11')).toMatchObject({ earned: 20, refunds: 1, refundDeduction: 10, chargebacks: 0, deduction: 0, adjustment: 10, owedAfter: 0, amount: 10 });
  });

  it('never pays below $0: with nothing earned that week it comes off the next commissions', async () => {
    db.rep_conversions = [...fullXi, conv('a', '2027-01-05T15:00:00.000Z', { refunded_at: '2027-01-13T15:00:00.000Z' }), conv('b', '2027-01-19T15:00:00.000Z')];
    expect(await week('2027-01-11')).toMatchObject({ earned: 0, refunds: 1, refundDeduction: 10, adjustment: 0, owedAfter: 10, amount: 0 });
    expect(await week('2027-01-18')).toMatchObject({ earned: 10, refunds: 0, owedBefore: 10, adjustment: 10, owedAfter: 0, amount: 0 });
  });

  it('refunded in the same week it was paid, it simply drops off as before', async () => {
    db.rep_conversions = [...fullXi, conv('a', '2027-01-05T15:00:00.000Z', { refunded_at: '2027-01-07T15:00:00.000Z' })];
    expect(refundedLater(db.rep_conversions.at(-1) as never)).toBe(false);
    expect(await week('2027-01-04')).toBeUndefined();
  });

  it('a refund made before the rule began changes no week already paid', async () => {
    db.rep_conversions = [...fullXi, conv('a', '2026-12-08T15:00:00.000Z', { refunded_at: '2026-12-16T15:00:00.000Z' }), conv('b', '2026-12-17T15:00:00.000Z')];
    expect(refundedLater(db.rep_conversions[11] as never)).toBe(false);
    expect(await week('2026-12-14')).toMatchObject({ earned: 10, refunds: 0, adjustment: 0, amount: 10 });
    expect(await week('2027-01-04')).toBeUndefined();
  });

  it('an order paid before the rule began, refunded after, is taken back', async () => {
    db.rep_conversions = [...fullXi, conv('a', '2026-12-08T15:00:00.000Z', { refunded_at: '2027-01-06T15:00:00.000Z' })];
    expect(await week('2026-12-07')).toMatchObject({ earned: 10, amount: 10 });
    expect(await week('2027-01-04')).toMatchObject({ refunds: 1, refundDeduction: 10, owedAfter: 10, amount: 0 });
  });

  it('keeps a Starting XI bonus: only the $10 comes back', async () => {
    // No one else in 1F: this order is Starting XI #1 and paid $35
    db.rep_conversions = [conv('a', '2027-01-05T15:00:00.000Z', { refunded_at: '2027-01-13T15:00:00.000Z' })];
    expect(await week('2027-01-04')).toMatchObject({ earned: 35, startingXi: [1] });
    expect(await week('2027-01-11')).toMatchObject({ refunds: 1, refundDeduction: 10, owedAfter: 10 });
  });

  it('a driver loses their $5', async () => {
    db.rep_conversions = [conv('a', '2027-01-05T15:00:00.000Z', { rep_code: '1D-W1-DR', rep_kind: 'driver', refunded_at: '2027-01-13T15:00:00.000Z' })];
    expect(await week('2027-01-11', '1D-W1-DR')).toMatchObject({ refunds: 1, refundDeduction: 5, owedAfter: 5 });
  });

  it('refunded, then its chargeback lost later: the commission is taken back once in all', async () => {
    db.rep_conversions = [conv('a', '2027-01-05T15:00:00.000Z', { refunded_at: '2027-01-13T15:00:00.000Z', charged_back_at: '2027-01-20T15:00:00.000Z' })];
    // Paid $35 (Starting XI #1): $10 back for the refund, then the other $25 for the chargeback
    expect(await week('2027-01-11')).toMatchObject({ refunds: 1, refundDeduction: 10, chargebacks: 0, owedAfter: 10 });
    expect(await week('2027-01-18')).toMatchObject({ refunds: 0, chargebacks: 1, deduction: 25, owedBefore: 10, owedAfter: 35 });
  });

  it('refunded after its chargeback was already lost: nothing more comes off', async () => {
    db.rep_conversions = [conv('a', '2027-01-05T15:00:00.000Z', { charged_back_at: '2027-01-13T15:00:00.000Z', refunded_at: '2027-01-20T15:00:00.000Z' })];
    expect(await week('2027-01-11')).toMatchObject({ chargebacks: 1, deduction: 35, refunds: 0, owedAfter: 35 });
    expect(await week('2027-01-18')).toMatchObject({ refunds: 0, refundDeduction: 0, owedBefore: 35, owedAfter: 35 });
  });

  it('the spreadsheet has the refunds taken back', async () => {
    db.rep_conversions = [...fullXi, conv('a', '2027-01-05T15:00:00.000Z', { refunded_at: '2027-01-13T15:00:00.000Z' })];
    const csv = payoutReportCsv(await buildPayoutReport(supabase, '2027-01-11'));
    const [head, line] = csv.split('\n');
    expect(head.endsWith('Same person as,Refunds taken back,Refunds taken back ($)')).toBe(true);
    expect(line.endsWith(',1,10.00')).toBe(true);
  });
});
