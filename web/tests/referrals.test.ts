import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Client 2026-10-10: "Referral: yes, let's build it. Give $15 / Get $15.
// Everyone gets a personal code and link in their account; the new customer
// gets $15 off their first order (min order applies), the referrer gets $15
// credit when that order completes. Members included." And: "Account credits
// (referral, Make It Right) still apply to members; they're money, not promos."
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
  const rows = () => (db[name] ||= []);
  const matching = () => rows().filter((r) => filters.every((f) => f(r))).slice(offset, offset + limit);
  const unique: Record<string, string[]> = { referral_codes: ['customer_id', 'code'], customer_credits: [] };
  const run = (): { data: unknown; error: unknown; count?: number } => {
    if (op === 'insert') {
      for (const key of unique[name] || []) if (rows().some((r) => r[key] === values[key])) return { data: null, error: { code: '23505' } };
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
      if (hit) Object.assign(hit, values);
      else rows().push({ id: nextId(), ...values });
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
    upsert: (v: Row, opts?: { onConflict?: string }) => ((op = 'upsert'), (values = v), (conflict = opts?.onConflict ?? null), b),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
    ilike: (c: string, v: string) => (filters.push((r) => String(r[c]).toLowerCase() === v.toLowerCase()), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
    not: () => b,
    gte: () => b,
    lt: (c: string, v: string) => (filters.push((r) => r[c] != null && String(r[c]) < v), b),
    lte: (c: string, v: string) => (filters.push((r) => r[c] != null && String(r[c]) <= v), b),
    order: () => b,
    limit: (n: number) => ((limit = n), b),
    range: (from: number, to: number) => ((offset = from), (limit = to - from + 1), b),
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
let signedInAuthId: string | null = null;
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedInAuthId ? { id: signedInAuthId } : null } }) } }),
}));
vi.mock('@/lib/rate-limiter', () => ({ checkRateLimitAsync: async () => ({ allowed: true, remaining: 9 }), getClientIp: () => '127.0.0.1' }));
vi.mock('@/lib/messaging', () => ({ messagingService: { dispatchStageNotification: async () => ({ success: true }) } }));
const contact = vi.fn(async () => ({ ok: true }));
vi.mock('@/lib/messaging/contact', () => ({ sendContactMessage: (...a: unknown[]) => contact(...(a as [])), sendSms: async () => ({ ok: true }) }));
const { reportErrorSpy } = vi.hoisted(() => ({ reportErrorSpy: vi.fn() }));
vi.mock('@/lib/error-reporting', async (original) => ({ ...(await original<Record<string, unknown>>()), reportError: reportErrorSpy }));

import {
  makeReferralCode,
  getOrCreateReferralCode,
  checkReferralForBooking,
  rewardReferralForDeliveredOrder,
  applyCreditToOrder,
  creditBalance,
  homeKey,
  reverseReferralForOrder,
} from '@/lib/referrals';
import { refundOrder } from '@/lib/refunds';
import { POST as squareWebhookPOST } from '@/app/api/payments/webhook/route';
import { POST as bookingPOST } from '@/app/api/bookings/route';
import { POST as validatePOST } from '@/app/api/promo/validate/route';
import { GET as referralLinkGET } from '@/app/r/[code]/route';
import { chatPriceList } from '@/lib/ai/price-list';
import { markHeldOrderPaid } from '@/lib/payment-recovery';

const supabase = admin as never;
const originalEnv = { ...process.env };
beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k];
  db.customers = [{ id: 'friend-1', email: 'riley@example.com', full_name: 'Riley Ref', role: 'customer', auth_id: 'auth-riley' }];
  db.referral_codes = [{ customer_id: 'friend-1', code: 'RILEY7K3Q' }];
  signedInAuthId = null;
  contact.mockClear();
  reportErrorSpy.mockClear();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
  delete process.env.SQUARE_ACCESS_TOKEN;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

const nextMonday = () => {
  const todayTx = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
  const d = new Date(`${todayTx}T12:00:00`);
  d.setDate(d.getDate() + 2);
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7));
  return d.toISOString().split('T')[0];
};
const book = (code: string, extra: Row = {}) =>
  bookingPOST(
    new Request('http://localhost/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        customer: { full_name: 'Nina New', email: 'nina@example.com', phone: '2145550101' },
        address: { street: '9 Elm St', city: 'Plano', state: 'TX', zip: '75024' },
        services: { type: 'wash_fold', dry_clean_items: [], estimated_weight_lbs: 20 },
        schedule: { pickup_date: nextMonday(), pickup_window: 'morning', express_tier: 'standard', frequency: 'one_time' },
        pricing: { subtotal: 0, total: 0, promo_code: code },
        consents: { payment_terms: true },
        ...extra,
      }),
    })
  );

describe('Codes', () => {
  it('first name plus 4 characters that cannot be misread; made once per customer', async () => {
    expect(makeReferralCode('Dana Lee')).toMatch(/^DANA[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/);
    expect(makeReferralCode('')).toMatch(/^F11[A-Z2-9]{4}$/);
    const first = await getOrCreateReferralCode(supabase, { id: 'c-9', full_name: 'Sam Smith' });
    expect(await getOrCreateReferralCode(supabase, { id: 'c-9', full_name: 'Sam Smith' })).toBe(first);
  });

  it('a first order only, and never your own code', async () => {
    expect(await checkReferralForBooking(supabase, 'riley7k3q', { customerId: null, email: 'nina@example.com' })).toEqual({ ok: true, referrerId: 'friend-1', code: 'RILEY7K3Q' });
    expect(await checkReferralForBooking(supabase, 'RILEY7K3Q', { customerId: null, email: 'Riley@example.com' })).toMatchObject({ ok: false, error: expect.stringContaining('your own') });
    db.orders = [{ id: 'o-old', customer_id: 'c-old', status: 'delivered' }];
    expect(await checkReferralForBooking(supabase, 'RILEY7K3Q', { customerId: 'c-old', email: 'old@example.com' })).toMatchObject({ ok: false, error: expect.stringContaining('first order') });
    expect(await checkReferralForBooking(supabase, 'NOPE1234', { customerId: null, email: 'x@example.com' })).toMatchObject({ ok: false });
  });
});

describe('Booking with a friend\'s code', () => {
  it('$15 off the first order, and the referral is recorded', async () => {
    const res = await book('RILEY7K3Q');
    expect(res.status).toBe(200);
    const order = db.orders[0];
    expect(order).toMatchObject({ promo_code: null, referral_code: 'RILEY7K3Q', referral_discount: 15 });
    // 20 lb wash & fold = $60, $15 off
    expect(order.discount_amount).toBe(15);
    expect(db.referrals).toEqual([expect.objectContaining({ referrer_customer_id: 'friend-1', referred_order_id: order.id, status: 'pending' })]);
  });

  it('applies when the new customer joins the Routine (money, not a promo)', async () => {
    const res = await book('RILEY7K3Q', {
      schedule: { pickup_date: nextMonday(), pickup_window: 'morning', express_tier: 'standard', frequency: 'weekly' },
      consents: { payment_terms: true, routine_terms: true },
    });
    expect(res.status).toBe(200);
    // $60 less 10% ($6) and $15
    expect(db.orders[0].discount_amount).toBe(21);
  });

  it('the promo box recognises it, and the link opens booking with it', async () => {
    const res = await validatePOST(new Request('http://localhost/api/promo/validate', { method: 'POST', body: JSON.stringify({ code: 'riley7k3q', email: 'nina@example.com' }) }));
    expect(await res.json()).toMatchObject({ valid: true, code: 'RILEY7K3Q', discount_type: 'referral', discount_value: 15 });
    const link = await referralLinkGET(new Request('http://localhost/r/riley7k3q') as never, { params: Promise.resolve({ code: 'riley7k3q' }) });
    expect(link.headers.get('location')).toBe('http://localhost/book?ref=RILEY7K3Q');
  });
});

describe('The referrer earns $15 when the order is delivered, and credit is used at intake', () => {
  it('rewarded once, and told', async () => {
    db.referrals = [{ id: 'ref-1', referrer_customer_id: 'friend-1', referred_customer_id: 'c-new', referred_order_id: 'o-first', status: 'pending' }];
    db.orders = [{ id: 'o-first', customer_id: 'c-new', status: 'delivered', payment_status: 'charged' }];
    expect(await rewardReferralForDeliveredOrder(supabase, 'o-first')).toBe(true);
    expect(await rewardReferralForDeliveredOrder(supabase, 'o-first')).toBe(false);
    expect(await creditBalance(supabase, 'friend-1')).toBe(15);
    expect(db.referrals[0].status).toBe('rewarded');
    expect(contact).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('$15 of credit is on your account') }));
  });

  it('credit comes off the next order once, never more than the total', async () => {
    db.customer_credits = [{ id: 'g1', customer_id: 'friend-1', amount: 15, reason: 'referral_reward' }, { id: 'g2', customer_id: 'friend-1', amount: 20, reason: 'make_it_right' }];
    expect(await applyCreditToOrder(supabase, 'friend-1', 'o-next', 30)).toBe(30);
    expect(await applyCreditToOrder(supabase, 'friend-1', 'o-next', 30)).toBe(30);
    expect(await creditBalance(supabase, 'friend-1')).toBe(5);
  });

  it('Eleven knows the program', () => {
    expect(chatPriceList()).toContain('Give $15, Get $15');
  });
});

// Client 2026-10-14: a field rep's code is stamped on the customer (the first one stays) and
// on the order, alongside a friend's referral code; a wrong or switched-off one is ignored.
describe('Rep codes at booking', () => {
  beforeEach(() => {
    db.territories = [{ id: '1D', name: 'Plano', zone_id: 'zone_1' }];
    db.reps = [
      { code: '1D-W1-JM', territory_id: '1D', rep_name: 'Jamie M', active: true },
      { code: '1D-W1-KO', territory_id: '1D', rep_name: 'Kim O', active: false },
    ];
  });
  const newCustomer = () => db.customers.find((c) => c.email === 'nina@example.com');

  it('stamps the rep code on the customer and the order, with a friend\'s referral too', async () => {
    const res = await book('RILEY7K3Q', { rep_code: ' 1d-w1-jm ' });
    expect(res.status).toBe(200);
    expect(db.orders[0]).toMatchObject({ rep_code: '1D-W1-JM', referral_code: 'RILEY7K3Q' });
    expect(newCustomer()).toMatchObject({ rep_code: '1D-W1-JM' });
  });

  it('a switched-off or unknown code never blocks the booking and is not stamped', async () => {
    expect((await book('', { rep_code: '1D-W1-KO' })).status).toBe(200);
    expect((await book('', { rep_code: 'NOPE' })).status).toBe(200);
    expect(db.orders.every((o) => !o.rep_code)).toBe(true);
    expect(newCustomer()?.rep_code ?? null).toBeNull();
  });

  it('the first code stays on the customer', async () => {
    await book('', { rep_code: '1D-W1-JM' });
    db.reps.push({ code: '1D-W2-AB', territory_id: '1D', rep_name: 'Alex B', active: true });
    await book('', { rep_code: '1D-W2-AB' });
    expect(newCustomer()).toMatchObject({ rep_code: '1D-W1-JM' });
    expect(db.orders.map((o) => o.rep_code)).toEqual(['1D-W1-JM', '1D-W2-AB']);
  });
});

// Client 2026-12-18, the $15 card: "$15 off the first order. Yes." and "If a rep's code is
// written on the card instead of a driver's, the neighbour should get the same $15." Any
// active rep code (field or driver, typed in either box, or stamped at signup) gives a new
// customer $15 off the first order. New means no order on this email or this phone. A
// friend's code is the one $15; with a promo code, the bigger discount wins.
describe('The $15 card: any rep code gives a new customer $15 off', () => {
  beforeEach(() => {
    db.territories = [{ id: '1D', name: 'Plano', zone_id: 'zone_1' }];
    db.reps = [
      { code: '1D-W1-JM', territory_id: '1D', rep_name: 'Jamie M', kind: 'field', active: true },
      { code: '1D-W1-DR', territory_id: '1D', rep_name: 'Dee R', kind: 'driver', active: true },
      { code: '1D-W1-KO', territory_id: '1D', rep_name: 'Kim O', kind: 'field', active: false },
    ];
  });
  const validate = (body: Row) =>
    validatePOST(new Request('http://localhost/api/promo/validate', { method: 'POST', body: JSON.stringify(body) }));

  it('$15 off from the rep code box, field or driver code', async () => {
    expect((await book('', { rep_code: '1d-w1-dr' })).status).toBe(200);
    // 20 lb wash & fold = $60, $15 off
    expect(db.orders[0]).toMatchObject({ rep_code: '1D-W1-DR', intro_discount: 15, discount_amount: 15, promo_code: null });
  });

  it('a rep code typed in the promo box counts as the rep code', async () => {
    expect((await book('1d-w1-jm')).status).toBe(200);
    expect(db.orders[0]).toMatchObject({ rep_code: '1D-W1-JM', intro_discount: 15, discount_amount: 15, promo_code: null });
  });

  it('a switched-off code gives nothing and never blocks', async () => {
    expect((await book('', { rep_code: '1D-W1-KO' })).status).toBe(200);
    expect(db.orders[0].intro_discount ?? 0).toBe(0);
    expect(db.orders[0].discount_amount).toBe(0);
  });

  it('not for a returning customer, by email or by phone; the booking still goes ahead', async () => {
    db.customers.push({ id: 'c-old', email: 'nina@example.com', phone: '+12145550199', auth_id: null });
    db.orders = [{ id: 'o-old', customer_id: 'c-old', status: 'delivered' }];
    expect((await book('', { rep_code: '1D-W1-JM' })).status).toBe(200);
    expect(db.orders[1]).toMatchObject({ rep_code: '1D-W1-JM', discount_amount: 0 });

    db.customers = db.customers.filter((c) => c.id !== 'c-old');
    db.customers.push({ id: 'c-phone', email: 'other@example.com', phone: '+12145550101', auth_id: null });
    db.orders = [{ id: 'o-old2', customer_id: 'c-phone', status: 'delivered' }];
    expect((await book('', { rep_code: '1D-W1-JM' })).status).toBe(200);
    expect(db.orders[1]).toMatchObject({ discount_amount: 0 });
  });

  it('a cancelled order does not make a customer returning', async () => {
    db.customers.push({ id: 'c-cx', email: 'nina@example.com', phone: '+12145550101', auth_id: null });
    db.orders = [{ id: 'o-cx', customer_id: 'c-cx', status: 'cancelled' }];
    expect((await book('', { rep_code: '1D-W1-JM' })).status).toBe(200);
    expect(db.orders[1]).toMatchObject({ intro_discount: 15, discount_amount: 15 });
  });

  it("a friend's code is the one $15; the rep keeps the sign-up", async () => {
    expect((await book('RILEY7K3Q', { rep_code: '1D-W1-JM' })).status).toBe(200);
    expect(db.orders[0]).toMatchObject({ referral_discount: 15, discount_amount: 15, rep_code: '1D-W1-JM' });
    expect(db.orders[0].intro_discount ?? 0).toBe(0);
  });

  it('with a promo code, the bigger discount wins', async () => {
    db.promo_codes = [
      { code: 'BIG20', discount_type: 'fixed', discount_value: 20, is_active: true, max_uses: null, current_uses: 0, valid_from: null, valid_until: null },
      { code: 'SMALL5', discount_type: 'fixed', discount_value: 5, is_active: true, max_uses: null, current_uses: 0, valid_from: null, valid_until: null },
    ];
    expect((await book('BIG20', { rep_code: '1D-W1-JM' })).status).toBe(200);
    expect(db.orders[0]).toMatchObject({ promo_code: 'BIG20', discount_amount: 20 });
    expect(db.orders[0].intro_discount ?? 0).toBe(0);
    db.orders = [];
    expect((await book('SMALL5', { rep_code: '1D-W1-JM' })).status).toBe(200);
    expect(db.orders[0]).toMatchObject({ promo_code: null, intro_discount: 15, discount_amount: 15 });
  });

  it('applies when the new customer joins the Routine', async () => {
    const res = await book('', {
      rep_code: '1D-W1-JM',
      schedule: { pickup_date: nextMonday(), pickup_window: 'morning', express_tier: 'standard', frequency: 'weekly' },
      consents: { payment_terms: true, routine_terms: true },
    });
    expect(res.status).toBe(200);
    // $60 less 10% ($6) and $15
    expect(db.orders[0]).toMatchObject({ intro_discount: 15, discount_amount: 21 });
  });

  it('the code stamped at signup counts on the first booking', async () => {
    db.customers.push({ id: 'c-signed', email: 'nina@example.com', phone: '+12145550101', auth_id: 'auth-nina', rep_code: '1D-W1-JM' });
    signedInAuthId = 'auth-nina';
    expect((await book('')).status).toBe(200);
    expect(db.orders[0]).toMatchObject({ customer_id: 'c-signed', rep_code: '1D-W1-JM', intro_discount: 15, discount_amount: 15 });
  });

  it('the promo box says what the code does, checked against email and phone', async () => {
    expect(await (await validate({ code: '1d-w1-jm', email: 'nina@example.com', phone: '(214) 555-0101' })).json()).toMatchObject({
      valid: true,
      code: '1D-W1-JM',
      discount_type: 'intro',
      discount_value: 15,
      message: 'Code accepted: $15 off your first order for new customers',
    });
    // A returning guest on this email hears it's for a first order
    db.customers.push({ id: 'c-back', email: 'nina@example.com', phone: '+12145550199', auth_id: null });
    db.orders = [{ id: 'o-old', customer_id: 'c-back', status: 'delivered' }];
    const back = await (await validate({ code: '1D-W1-JM', email: 'nina@example.com' })).json();
    expect(back).toMatchObject({ valid: false, discount_type: 'intro', message: expect.stringContaining('first order') });
    expect(await (await validate({ code: '1D-W1-KO', email: 'nina@example.com' })).json()).toMatchObject({ valid: false });
  });

  it("the promo box can't be used to look up a phone number or a registered account", async () => {
    db.customers.push({ id: 'c-phone', email: 'other@example.com', phone: '+12145550101', auth_id: null });
    db.customers.push({ id: 'c-acct', email: 'acct@example.com', phone: '+12145550188', auth_id: 'auth-acct' });
    db.orders = [
      { id: 'o-1', customer_id: 'c-phone', status: 'delivered' },
      { id: 'o-2', customer_id: 'c-acct', status: 'delivered' },
    ];
    expect(await (await validate({ code: '1D-W1-JM', email: 'nina@example.com', phone: '2145550101' })).json()).toMatchObject({ valid: true });
    expect(await (await validate({ code: '1D-W1-JM', email: 'acct@example.com' })).json()).toMatchObject({ valid: true });
    // The booking itself checks the phone before anything is charged
    expect((await book('', { rep_code: '1D-W1-JM' })).status).toBe(200);
    expect(db.orders[2]).toMatchObject({ discount_amount: 0 });
  });

  it('an email in other capitals is the same customer', async () => {
    db.customers.push({ id: 'c-caps', email: 'Nina@Example.com', phone: '+12145550199', auth_id: null });
    db.orders = [{ id: 'o-caps', customer_id: 'c-caps', status: 'delivered' }];
    expect((await book('', { rep_code: '1D-W1-JM' })).status).toBe(200);
    expect(db.orders[1]).toMatchObject({ rep_code: '1D-W1-JM', discount_amount: 0 });
  });

  it("a switched-off code in the promo box never blocks a member's booking", async () => {
    const res = await book('1D-W1-KO', {
      schedule: { pickup_date: nextMonday(), pickup_window: 'morning', express_tier: 'standard', frequency: 'weekly' },
      consents: { payment_terms: true, routine_terms: true },
    });
    expect(res.status).toBe(200);
    expect(db.orders[0].intro_discount ?? 0).toBe(0);
  });

  it('a switched-off typed code falls back to the one stamped at signup, on screen as at booking', async () => {
    db.customers.push({ id: 'c-signed', email: 'nina@example.com', phone: '+12145550101', auth_id: 'auth-nina', rep_code: '1D-W1-JM' });
    signedInAuthId = 'auth-nina';
    expect(await (await validate({ code: '1D-W1-KO', email: 'nina@example.com' })).json()).toMatchObject({ valid: true, code: '1D-W1-JM' });
    expect(await (await validate({ intro: true, email: 'nina@example.com' })).json()).toMatchObject({ valid: true, discount_value: 15 });
    expect((await book('', { rep_code: '1D-W1-KO' })).status).toBe(200);
    expect(db.orders[0]).toMatchObject({ rep_code: '1D-W1-JM', intro_discount: 15 });
  });
});

// Client 2026-12-18: "Credit the customer who shared the card. Yes." and "The 'Who gave you
// this card?' step should take the number quietly and never show whose it is. The sharer's
// credit should land once the first order is delivered and paid."
describe('The $15 card: the customer who shared it earns $15', () => {
  beforeEach(() => {
    db.territories = [{ id: '1D', name: 'Plano', zone_id: 'zone_1' }];
    db.reps = [{ code: '1D-W1-DR', territory_id: '1D', rep_name: 'Dee R', kind: 'driver', active: true }];
    db.customers.push({ id: 'sharer-1', email: 'sam@example.com', phone: '+14695550123', full_name: 'Sam Share', role: 'customer', auth_id: 'auth-sam', sms_consent: true });
    db.orders = [{ id: 'o-sam', customer_id: 'sharer-1', status: 'delivered', payment_status: 'charged' }];
  });
  const bookWithCard = (sharerPhone: string, extra: Row = {}) => book('', { rep_code: '1D-W1-DR', card_sharer_phone: sharerPhone, ...extra });
  const cardReferrals = () => (db.referrals || []).filter((r) => r.source === 'card');

  it("records the sharer quietly: the answer is the same whether the number matched or not", async () => {
    const matched = await (await bookWithCard('(469) 555-0123')).json();
    const order = db.orders.find((o) => o.customer_id !== 'sharer-1')!;
    expect(cardReferrals()).toEqual([expect.objectContaining({ referrer_customer_id: 'sharer-1', referred_order_id: order.id, code: '1D-W1-DR', status: 'pending' })]);
    expect(JSON.stringify(matched)).not.toMatch(/Sam|sharer|4695550123/);
  });

  it('an unmatched number is dropped and never stored', async () => {
    expect((await bookWithCard('972 555 0777')).status).toBe(200);
    expect(cardReferrals()).toEqual([]);
    expect(JSON.stringify(db)).not.toContain('5550777');
  });

  it('only a customer with a delivered order, who is not the booker', async () => {
    // No delivered order yet
    db.orders = [{ id: 'o-sam', customer_id: 'sharer-1', status: 'in_cleaning' }];
    await bookWithCard('4695550123');
    expect(cardReferrals()).toEqual([]);
  });

  it('never the booker: same phone, same email or same address', async () => {
    db.customers.push({ id: 'twin', email: 'nina@example.com', phone: '+12145550188', role: 'customer', auth_id: null });
    db.orders.push({ id: 'o-twin', customer_id: 'twin', status: 'cancelled' });
    db.orders.push({ id: 'o-twin2', customer_id: 'other', status: 'cancelled' });
    // The booker's own number
    await bookWithCard('2145550101');
    // The sharer at the booker's address
    db.addresses = [{ id: 'a-sam', customer_id: 'sharer-1', street: '9 ELM STREET', zip: '75024' }];
    await bookWithCard('4695550123');
    expect(cardReferrals()).toEqual([]);
  });

  it('one home however it is typed; a neighbour in another apartment is someone else', async () => {
    expect(homeKey({ street: '123 Main St', zip: '75024' })).toBe(homeKey({ street: '123 main street.', zip: '75024-1234' }));
    expect(homeKey({ street: '123 N Main St', unit: 'Apt 4', zip: '75024' })).toBe(homeKey({ street: '123 Main Street', unit: '#4', zip: '75024' }));
    expect(homeKey({ street: '123 Main St', unit: 'Apt 4', zip: '75024' })).not.toBe(homeKey({ street: '123 Main St', unit: 'Apt 5', zip: '75024' }));

    db.addresses = [{ id: 'a-sam', customer_id: 'sharer-1', street: '9 Elm Street', unit: 'Apt 2', zip: '75024' }];
    await bookWithCard('4695550123', { address: { street: '9 Elm St', unit: 'Apt 3', city: 'Plano', state: 'TX', zip: '75024' } });
    expect(cardReferrals()).toHaveLength(1);
  });

  it('the sharer needs a delivered order they paid for', async () => {
    db.orders = [{ id: 'o-sam', customer_id: 'sharer-1', status: 'delivered', payment_status: 'failed' }];
    await bookWithCard('4695550123');
    expect(cardReferrals()).toEqual([]);
  });

  it('a sharer with the same email as the booker is the booker', async () => {
    const sam = db.customers.find((c) => c.id === 'sharer-1')!;
    sam.email = 'NINA@example.com';
    sam.auth_id = null;
    await book('', { rep_code: '1D-W1-DR', card_sharer_phone: '4695550123', customer: { full_name: 'Nina New', email: 'nina@example.com', phone: '2145550101' } });
    expect(cardReferrals()).toEqual([]);
  });

  it('not for staff, a returning customer, or with no rep code', async () => {
    db.customers.find((c) => c.id === 'sharer-1')!.role = 'driver';
    await bookWithCard('4695550123');
    expect(cardReferrals()).toEqual([]);
    db.customers.find((c) => c.id === 'sharer-1')!.role = 'customer';
    await book('', { card_sharer_phone: '4695550123' });
    expect(cardReferrals()).toEqual([]);
    // Now Nina has an order: she is returning
    await bookWithCard('4695550123');
    expect(cardReferrals()).toEqual([]);
  });

  it("a friend's code is the referral; the card's number is ignored", async () => {
    await book('RILEY7K3Q', { rep_code: '1D-W1-DR', card_sharer_phone: '4695550123' });
    expect(db.referrals).toEqual([expect.objectContaining({ referrer_customer_id: 'friend-1', source: 'code' })]);
  });

  it('the credit lands once the first order is delivered and paid, with its own message', async () => {
    await bookWithCard('4695550123');
    const order = db.orders.find((o) => o.customer_id !== 'sharer-1')!;
    order.status = 'delivered';
    order.payment_status = 'failed';
    expect(await rewardReferralForDeliveredOrder(supabase, order.id as string)).toBe(false);
    expect(await creditBalance(supabase, 'sharer-1')).toBe(0);

    // Paid later through Payment Needed: the credit lands then
    order.total = 50;
    const paid = await markHeldOrderPaid(supabase, order as never, { squarePaymentId: 'sq_pay_12345678', actorLabel: 'Owner' });
    expect(paid.ok).toBe(true);
    expect(await creditBalance(supabase, 'sharer-1')).toBe(15);
    expect(contact).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('shared your card') }));
  });

  it('paid but not yet delivered: no credit until delivery', async () => {
    await bookWithCard('4695550123');
    const order = db.orders.find((o) => o.customer_id !== 'sharer-1')!;
    order.status = 'in_cleaning';
    order.payment_status = 'charged';
    expect(await rewardReferralForDeliveredOrder(supabase, order.id as string)).toBe(false);
    order.status = 'delivered';
    expect(await rewardReferralForDeliveredOrder(supabase, order.id as string)).toBe(true);
  });
});

describe('The $15 back: a full refund or a lost chargeback (client 2026-12-18)', () => {
  const setup = (status: 'pending' | 'rewarded' = 'rewarded') => {
    db.customers.push({ id: 'sharer-1', email: 'sam@example.com', phone: '+14695550123', full_name: 'Sam Share', role: 'customer' });
    db.orders = [
      { id: 'o-new', order_number: 'F11-2026-NEW1', customer_id: 'new-1', status: 'delivered', payment_status: 'charged', payment_id: 'PAY_NEW', total: 60, refunded_amount: 0 },
    ];
    db.referrals = [{ id: 'ref-1', referrer_customer_id: 'sharer-1', referred_customer_id: 'new-1', referred_order_id: 'o-new', code: '1D-W1-DR', status, source: 'card' }];
    db.customer_credits = status === 'rewarded' ? [{ id: 'cr-1', customer_id: 'sharer-1', amount: 15, reason: 'referral_reward', referral_id: 'ref-1' }] : [];
    db.rep_conversions = [{ id: 'rc-1', customer_id: 'new-1', order_id: 'o-new', rep_code: '1D-W1-DR', captured_at: '2026-12-01T15:00:00.000Z', refunded_at: null, charged_back_at: null }];
  };
  const order = () => db.orders.find((o) => o.id === 'o-new')! as never;
  const reversals = () => db.customer_credits.filter((c) => c.reason === 'referral_reversed');
  // Square's own shape: state changes come as dispute.state.updated, the payment under disputed_payment
  const dispute = (state: string, type = 'dispute.state.updated', paymentId = 'PAY_NEW') =>
    squareWebhookPOST(
      new Request('http://localhost/api/payments/webhook', {
        method: 'POST',
        body: JSON.stringify({ type, data: { type: 'dispute', id: 'DP_9', object: { dispute: { id: 'DP_9', disputed_payment: { payment_id: paymentId }, state, amount_money: { amount: 6000 } } } } }),
      })
    );
  const shortAlert = () => reportErrorSpy.mock.calls.find((c) => String(c[0]).startsWith('referrals/reverse/'));

  it("a full refund takes the sharer's $15 back off their unused credit, once", async () => {
    setup();
    const refund = await refundOrder(supabase, order(), { amount: 60, idempotencyKey: 'claim-1', reason: 'Make It Right', actorLabel: 'Owner' });
    expect(refund.ok).toBe(true);
    expect(await creditBalance(supabase, 'sharer-1')).toBe(0);
    expect(reversals()).toEqual([expect.objectContaining({ customer_id: 'sharer-1', amount: -15, referral_id: 'ref-1', order_id: 'o-new' })]);
    expect(db.referrals[0].status).toBe('void');
    // Square's webhook re-syncs the same refund later: nothing more is taken
    expect(await reverseReferralForOrder(supabase, 'o-new', 'refund')).toBe('none');
    expect(reversals()).toHaveLength(1);
  });

  it('a partial refund leaves the $15 where it is', async () => {
    setup();
    await refundOrder(supabase, order(), { amount: 20, idempotencyKey: 'claim-2', reason: 'One shirt', actorLabel: 'Owner' });
    expect(await creditBalance(supabase, 'sharer-1')).toBe(15);
    expect(db.referrals[0].status).toBe('rewarded');
  });

  it('credit already spent: only what is left comes back, and the owner gets an alert the customer never sees', async () => {
    setup();
    db.customer_credits.push({ id: 'cr-2', customer_id: 'sharer-1', amount: -10, reason: 'used', order_id: 'o-sam-2' });
    expect(await reverseReferralForOrder(supabase, 'o-new', 'refund')).toBe('short');
    expect(reversals()).toEqual([expect.objectContaining({ amount: -5 })]);
    expect(await creditBalance(supabase, 'sharer-1')).toBe(0);
    const [, message, opts] = shortAlert()!;
    expect(opts).toEqual({ alert: true });
    expect(String(message)).toContain('F11-2026-NEW1');
    expect(String(message)).toContain('$10.00 of the $15');
    expect(String(message)).toContain('shared the card');
    expect(String(message)).not.toContain('Sam');
    // Nothing on the order's timeline, which its customer can read
    expect(db.order_events ?? []).toEqual([]);
  });

  it('all of it spent: nothing to take, still noted, never a negative balance', async () => {
    setup();
    db.customer_credits.push({ id: 'cr-2', customer_id: 'sharer-1', amount: -15, reason: 'used', order_id: 'o-sam-2' });
    expect(await reverseReferralForOrder(supabase, 'o-new', 'chargeback')).toBe('short');
    expect(reversals()).toEqual([]);
    expect(String(shortAlert()![1])).toMatch(/charged back.*\$15\.00 of the \$15/);
  });

  it('refunded just as the $15 landed (granted, status not yet moved): it still comes back', async () => {
    setup('pending');
    db.customer_credits.push({ id: 'cr-1', customer_id: 'sharer-1', amount: 15, reason: 'referral_reward', referral_id: 'ref-1' });
    expect(await reverseReferralForOrder(supabase, 'o-new', 'refund')).toBe('reversed');
    expect(await creditBalance(supabase, 'sharer-1')).toBe(0);
  });

  it('refunded before the $15 landed: the referral is voided and never pays', async () => {
    setup('pending');
    await refundOrder(supabase, order(), { amount: 60, idempotencyKey: 'claim-3', reason: 'Lost item', actorLabel: 'Owner' });
    expect(db.referrals[0].status).toBe('void');
    expect(await rewardReferralForDeliveredOrder(supabase, 'o-new')).toBe(false);
    expect(await creditBalance(supabase, 'sharer-1')).toBe(0);
  });

  it("a lost chargeback takes the $15 back and notes it for the rep's payout, once however often Square sends it", async () => {
    setup();
    expect((await dispute('EVIDENCE_REQUIRED', 'dispute.created')).status).toBe(200);
    expect(await creditBalance(supabase, 'sharer-1')).toBe(15);
    expect(db.rep_conversions[0].charged_back_at).toBeNull();

    expect((await dispute('LOST')).status).toBe(200);
    expect(await creditBalance(supabase, 'sharer-1')).toBe(0);
    const lostAt = db.rep_conversions[0].charged_back_at;
    expect(lostAt).toEqual(expect.any(String));

    await dispute('LOST');
    expect(reversals()).toHaveLength(1);
    expect(db.rep_conversions[0].charged_back_at).toBe(lostAt);
  });

  it('a dispute won, or accepted without a fight', async () => {
    setup();
    await dispute('WON');
    expect(await creditBalance(supabase, 'sharer-1')).toBe(15);
    await dispute('ACCEPTED');
    expect(await creditBalance(supabase, 'sharer-1')).toBe(0);
  });

  it("a friend's code comes back off the same way", async () => {
    setup();
    db.referrals[0].source = 'code';
    db.referrals[0].referrer_customer_id = 'friend-1';
    db.customer_credits[0].customer_id = 'friend-1';
    db.customer_credits.push({ id: 'cr-2', customer_id: 'friend-1', amount: -15, reason: 'used', order_id: 'o-riley' });
    expect(await reverseReferralForOrder(supabase, 'o-new', 'refund')).toBe('short');
    expect(String(shortAlert()![1])).toContain('the referring customer');
  });

  it('a chargeback on a top-up payment finds its order through order_payments', async () => {
    setup();
    db.order_payments = [{ id: 'op-1', order_id: 'o-new', square_payment_id: 'PAY_TOPUP', kind: 'top_up', amount: 12, status: 'completed' }];
    await dispute('LOST', 'dispute.state.updated', 'PAY_TOPUP');
    expect(await creditBalance(supabase, 'sharer-1')).toBe(0);
    expect(db.rep_conversions[0].charged_back_at).toEqual(expect.any(String));
  });
});
