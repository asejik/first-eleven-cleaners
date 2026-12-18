import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeRpc } from './helpers/fake-create-booking';

// ---------------------------------------------------------------------------
// Minimal fake Supabase client: records writes, answers reads from fixtures
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
const writes: { table: string; op: 'insert' | 'update'; values: Row }[] = [];
let fixtures: Record<string, Row | null> = {};
/** Set to a create_booking refusal ('window_full', ...) to make the booking fail after the hold */
let refuseBooking: string | null = null;

function builder(table: string) {
  let op: 'select' | 'insert' | 'update' = 'select';
  let values: Row = {};
  let isCount = false;
  const result = () => {
    if (isCount) return { count: 0, error: null };
    if (op === 'insert') return { data: { id: `${table}-new-id`, ...values }, error: null };
    if (op === 'update') return { data: { id: `${table}-updated`, ...values }, error: null };
    return { data: fixtures[table] ?? null, error: null };
  };
  const b: Record<string, unknown> = {
    select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
      if (opts?.head) isCount = true;
      return b;
    },
    insert: (v: Row) => {
      op = 'insert';
      values = v;
      writes.push({ table, op, values: v });
      return b;
    },
    update: (v: Row) => {
      op = 'update';
      values = v;
      writes.push({ table, op, values: v });
      return b;
    },
    delete: () => b,
    eq: () => b,
    neq: () => b,
    ilike: () => b,
    order: () => b,
    limit: () => b,
    maybeSingle: async () => result(),
    single: async () => result(),
    then: (resolve: (r: unknown) => unknown) => Promise.resolve(result()).then(resolve),
  };
  return b;
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: (table: string) => builder(table), rpc: fakeRpc(builder, { refuse: () => refuseBooking }) }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock('@/lib/supabase/auth-helpers', () => ({
  verifyApiAuth: async () => ({ customer: { id: 'staff-1', full_name: 'Intake Tester', role: 'intake_staff' }, user: {} }),
}));
vi.mock('@/lib/messaging', () => ({
  messagingService: { dispatchStageNotification: vi.fn(async () => ({ success: true })) },
}));
vi.mock('@/lib/rate-limiter', () => ({
  checkRateLimitAsync: async () => ({ allowed: true, remaining: 9 }),
  getClientIp: () => '127.0.0.1',
}));
vi.mock('@/lib/storage', () => ({ resolveAndUploadPhotoUrl: async (url: string) => url }));

import { saveCardOnFile, chargeCardOnFile, getSquareConfig } from '@/lib/square';
import { calculateOrderFinancials, DRY_CLEAN_PRICES } from '@/lib/constants';
import { POST as bookingPOST } from '@/app/api/bookings/route';
import { POST as intakePOST } from '@/app/api/intake/route';

// ---------------------------------------------------------------------------
// Fake Square API
// ---------------------------------------------------------------------------
type SquareCall = { path: string; body: Record<string, unknown> };
let squareCalls: SquareCall[] = [];

function stubSquare(responses: Record<string, { status: number; body: unknown }>) {
  squareCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const path = url.replace(/^https:\/\/connect\.squareup(sandbox)?\.com\/v2/, '');
      squareCalls.push({ path, body: JSON.parse(String(init?.body || '{}')) });
      const r = responses[path] || { status: 404, body: { errors: [{ detail: 'not stubbed' }] } };
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
    })
  );
}

const originalEnv = { ...process.env };

function useSandboxSquare() {
  process.env.SQUARE_ACCESS_TOKEN = 'EAAAtest-sandbox-token';
  process.env.NEXT_PUBLIC_SQUARE_LOCATION_ID = 'LOC123';
  process.env.SQUARE_ENVIRONMENT = 'sandbox';
}

beforeEach(() => {
  writes.length = 0;
  fixtures = {};
  refuseBooking = null;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://exampleref.supabase.co';
  useSandboxSquare();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...originalEnv };
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Next Monday in Texas time, always a valid future route day for Zone 1
function nextMonday(): string {
  const todayTx = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
  const d = new Date(`${todayTx}T12:00:00`);
  d.setDate(d.getDate() + 2); // first Monday at least 2 days ahead (standard minimum, PR-12)
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7));
  return d.toISOString().split('T')[0];
}

function bookingRequest(paymentToken: string | null, pickupDate: string = nextMonday(), acceptTerms = true) {
  return new Request('http://localhost/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customer: { full_name: 'Pay Tester', email: 'pay.tester@example.com', phone: '2145550100' },
      address: { street: '100 Test St', city: 'Dallas', state: 'TX', zip: '75205' },
      services: { type: 'dry_clean', dry_clean_items: [{ garment_type: 'dress', quantity: 4 }], estimated_weight_lbs: 0 },
      schedule: { pickup_date: pickupDate, pickup_window: 'morning', express_tier: 'standard', frequency: 'one_time' },
      payment_method: { card_brand: 'visa', last_4: '1111', payment_token: paymentToken },
      consents: { sms_order_updates: false, sms_promotions: false, payment_terms: acceptTerms },
    }),
  });
}

// ---------------------------------------------------------------------------
describe('Square card-on-file helpers (SEC-06)', () => {
  it('creates a Square customer, then saves the card to it', async () => {
    stubSquare({
      '/customers': { status: 200, body: { customer: { id: 'SQ_CUST' } } },
      '/cards': { status: 200, body: { card: { id: 'ccof:CARD', card_brand: 'VISA', last_4: '1111' } } },
    });
    const result = await saveCardOnFile(getSquareConfig(), {
      cardToken: 'cnon:token',
      email: 'a@example.com',
      fullName: 'A Person',
      referenceId: 'cust-1',
    });
    expect(result).toEqual({ ok: true, card: { squareCustomerId: 'SQ_CUST', cardId: 'ccof:CARD', brand: 'VISA', last4: '1111' } });
    expect(squareCalls.map((c) => c.path)).toEqual(['/customers', '/cards']);
    expect(squareCalls[1].body).toMatchObject({ source_id: 'cnon:token', card: { customer_id: 'SQ_CUST' } });
  });

  it('reuses an existing Square customer', async () => {
    stubSquare({ '/cards': { status: 200, body: { card: { id: 'ccof:CARD2' } } } });
    const result = await saveCardOnFile(getSquareConfig(), {
      cardToken: 'cnon:token',
      existingSquareCustomerId: 'SQ_EXISTING',
      email: 'a@example.com',
      fullName: 'A Person',
      referenceId: 'cust-1',
    });
    expect(result.ok).toBe(true);
    expect(squareCalls.map((c) => c.path)).toEqual(['/cards']);
  });

  it('charges the saved card in cents with a deterministic idempotency key within Square limits', async () => {
    stubSquare({ '/payments': { status: 200, body: { payment: { id: 'PAY1', status: 'COMPLETED' } } } });
    const orderId = '58046cf5-aa31-47bf-853f-d6bebe06a2c6';
    const result = await chargeCardOnFile(getSquareConfig(), {
      squareCustomerId: 'SQ_CUST',
      cardId: 'ccof:CARD',
      amount: 50.17,
      orderId,
      orderNumber: 'F11-2026-TEST',
    });
    expect(result).toEqual({ ok: true, paymentId: 'PAY1', status: 'COMPLETED' });
    const body = squareCalls[0].body as { amount_money: { amount: number }; idempotency_key: string; source_id: string; location_id: string };
    expect(body.amount_money.amount).toBe(5017);
    expect(body.source_id).toBe('ccof:CARD');
    expect(body.location_id).toBe('LOC123');
    expect(body.idempotency_key.length).toBeLessThanOrEqual(45);
    expect(body.idempotency_key).toBe(`int_${orderId.replace(/-/g, '')}_5017`);
  });
});

describe('Booking stores a card on file and never marks an order charged (SEC-05)', () => {
  it('saves the card and creates the order with no payment ID (hold scheduled for a later pickup)', async () => {
    // Wednesday 2026-10-07, noon in Dallas; pickup the following Monday is more than 2 days out
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-07T12:00:00-05:00'));
    stubSquare({
      '/customers': { status: 200, body: { customer: { id: 'SQ_CUST' } } },
      '/cards': { status: 200, body: { card: { id: 'ccof:CARD' } } },
    });
    const res = await bookingPOST(bookingRequest('cnon:card-token', '2026-10-12'));
    expect(res.status).toBe(200);

    const order = writes.find((w) => w.table === 'orders' && w.op === 'insert')?.values;
    expect(order).toMatchObject({
      payment_status: 'pending',
      payment_id: null,
      square_customer_id: 'SQ_CUST',
      square_card_id: 'ccof:CARD',
      hold_status: 'scheduled',
      hold_payment_id: null,
      payment_terms_version: '2026-10-06',
    });
    expect(squareCalls.map((c) => c.path)).toEqual(['/customers', '/cards']);
    expect(writes).toContainEqual({ table: 'customers', op: 'update', values: { square_customer_id: 'SQ_CUST' } });
  });

  it('rejects the booking and creates no order when Square declines the card', async () => {
    stubSquare({
      '/customers': { status: 200, body: { customer: { id: 'SQ_CUST' } } },
      '/cards': { status: 400, body: { errors: [{ code: 'CARD_DECLINED', detail: 'Card declined.' }] } },
    });
    const res = await bookingPOST(bookingRequest('cnon:declined'));
    expect(res.status).toBe(402);
    expect(writes.some((w) => w.table === 'orders')).toBe(false);
  });

  it('holds the estimate x 1.20 at booking when pickup is within 2 days (client 2026-10-06, Part A)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-07T12:00:00-05:00'));
    stubSquare({
      '/customers': { status: 200, body: { customer: { id: 'SQ_CUST' } } },
      '/cards': { status: 200, body: { card: { id: 'ccof:CARD' } } },
      '/payments': { status: 200, body: { payment: { id: 'HOLD_1', status: 'APPROVED', delayed_until: '2026-10-14T17:00:00Z' } } },
    });
    const res = await bookingPOST(bookingRequest('cnon:card-token', '2026-10-09'));
    expect(res.status).toBe(200);

    // 4 basic dresses at $15.99 = $63.96, + 3% fee = $65.88, + 8.25% tax = $71.32; x 1.20 = $85.58
    const hold = squareCalls.find((c) => c.path === '/payments')?.body;
    expect(hold).toMatchObject({ autocomplete: false, delay_action: 'CANCEL', amount_money: { amount: 8558, currency: 'USD' } });
    const order = writes.find((w) => w.table === 'orders' && w.op === 'insert')?.values;
    expect(order).toMatchObject({
      payment_status: 'authorized',
      payment_id: null,
      hold_payment_id: 'HOLD_1',
      hold_amount: 85.58,
      hold_expires_at: '2026-10-14T17:00:00Z',
      hold_status: 'held',
    });
    expect(order?.payment_terms_accepted_at).toEqual(expect.any(String));
    expect(writes).toContainEqual(
      expect.objectContaining({ table: 'order_payments', op: 'insert', values: expect.objectContaining({ kind: 'hold', square_payment_id: 'HOLD_1', amount: 85.58 }) })
    );
  });

  it('refuses the booking when Square declines the hold', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-07T12:00:00-05:00'));
    stubSquare({
      '/customers': { status: 200, body: { customer: { id: 'SQ_CUST' } } },
      '/cards': { status: 200, body: { card: { id: 'ccof:CARD' } } },
      '/payments': { status: 402, body: { errors: [{ code: 'INSUFFICIENT_FUNDS', detail: 'Insufficient funds.' }] } },
    });
    const res = await bookingPOST(bookingRequest('cnon:card-token', '2026-10-09'));
    expect(res.status).toBe(402);
    expect((await res.json()).error).toContain("couldn't be authorized for the estimated total ($85.58)");
    expect(writes.some((w) => w.table === 'orders')).toBe(false);
  });

  it('releases the hold when the booking is refused after it was placed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-07T12:00:00-05:00'));
    refuseBooking = 'window_full';
    stubSquare({
      '/customers': { status: 200, body: { customer: { id: 'SQ_CUST' } } },
      '/cards': { status: 200, body: { card: { id: 'ccof:CARD' } } },
      '/payments': { status: 200, body: { payment: { id: 'HOLD_1', status: 'APPROVED' } } },
      '/payments/HOLD_1/cancel': { status: 200, body: { payment: { id: 'HOLD_1', status: 'CANCELED' } } },
    });
    const res = await bookingPOST(bookingRequest('cnon:card-token', '2026-10-09'));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('full capacity');
    expect(squareCalls.map((c) => c.path)).toContain('/payments/HOLD_1/cancel');
    expect(writes.some((w) => w.table === 'order_payments')).toBe(false);
  });

  it('refuses a booking without the payment terms ticked', async () => {
    stubSquare({});
    const res = await bookingPOST(bookingRequest('cnon:card-token', nextMonday(), false));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Please accept the payment terms to book your pickup.');
    expect(squareCalls).toHaveLength(0);
  });

  it('requires a card token when Square is configured', async () => {
    stubSquare({});
    const res = await bookingPOST(bookingRequest(null));
    expect(res.status).toBe(400);
    expect(squareCalls).toHaveLength(0);
  });
});

describe('Intake charges the saved card for the full taxed total (SEC-05, SEC-06)', () => {
  const baseOrder = {
    id: '58046cf5-aa31-47bf-853f-d6bebe06a2c6',
    order_number: 'F11-2026-TEST',
    order_type: 'dry_clean',
    status: 'picked_up',
    pickup_date: '2026-10-06',
    pickup_window: 'morning',
    delivery_date: '2026-10-08',
    delivery_window: 'morning',
    weight_lbs: null,
    discount_amount: 0,
    express_tier: 'express_24hr',
    promo_code: 'KICKOFF15',
    payment_status: 'authorized',
    payment_id: null,
    square_customer_id: 'SQ_CUST',
    square_card_id: 'ccof:CARD',
    notes: 'Recurring Plan: Weekly',
    customer: { id: 'cust-1', full_name: 'Pay Tester', phone: '2145550100', email: 'pay.tester@example.com' },
  };

  function intakeRequest() {
    return new Request('http://localhost/api/intake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: baseOrder.id, weight_lbs: 0, dry_clean_items: [{ garment_type: 'dress', quantity: 4 }] }),
    });
  }

  it('includes Express surcharge, discounts, environmental fee and tax, and charges the saved card', async () => {
    fixtures.orders = { ...baseOrder };
    stubSquare({ '/payments': { status: 200, body: { payment: { id: 'PAY1', status: 'COMPLETED' } } } });

    const res = await intakePOST(intakeRequest());
    const body = await res.json();

    const expected = calculateOrderFinancials({
      subtotal: 4 * DRY_CLEAN_PRICES.dress.price,
      isExpress: true,
      discountPercent: 15,
      frequency: 'weekly',
    });
    expect(expected.salesTax).toBeGreaterThan(0);
    expect(body.total).toBe(expected.finalTotal);
    expect(body.payment_status).toBe('charged');

    const charge = squareCalls.find((c) => c.path === '/payments')?.body as { amount_money: { amount: number }; source_id: string };
    expect(charge.amount_money.amount).toBe(Math.round(expected.finalTotal * 100));
    expect(charge.source_id).toBe('ccof:CARD');

    const update = writes.find((w) => w.table === 'orders' && w.op === 'update')?.values;
    expect(update).toMatchObject({ payment_status: 'charged', payment_id: 'PAY1', total: expected.finalTotal });
  });

  it("keeps a rep code's $15 off the first order (client 2026-12-18)", async () => {
    fixtures.orders = { ...baseOrder, promo_code: null, intro_discount: 15 };
    stubSquare({ '/payments': { status: 200, body: { payment: { id: 'PAY1', status: 'COMPLETED' } } } });

    const body = await (await intakePOST(intakeRequest())).json();
    const expected = calculateOrderFinancials({ subtotal: 4 * DRY_CLEAN_PRICES.dress.price, isExpress: true, discountAmount: 15, frequency: 'weekly' });
    expect(body.total).toBe(expected.finalTotal);
  });

  it('captures the actual total from the card hold, lowering it first (client 2026-10-06, Part A)', async () => {
    fixtures.orders = { ...baseOrder, hold_payment_id: 'HOLD_1', hold_amount: 500, hold_status: 'held', hold_expires_at: '2999-01-01T00:00:00Z' };
    stubSquare({
      '/payments/HOLD_1': { status: 200, body: { payment: { id: 'HOLD_1', version_token: 'v1' } } },
      '/payments/HOLD_1/complete': { status: 200, body: { payment: { id: 'HOLD_1', status: 'COMPLETED' } } },
    });

    const body = await (await intakePOST(intakeRequest())).json();
    expect(body.payment_status).toBe('charged');
    expect(squareCalls.map((c) => c.path)).toEqual(['/payments/HOLD_1', '/payments/HOLD_1', '/payments/HOLD_1/complete']);
    expect(squareCalls[1].body).toMatchObject({ payment: { amount_money: { amount: Math.round(body.total * 100) } } });

    const update = writes.find((w) => w.table === 'orders' && w.op === 'update' && w.values.status === 'weighed_itemized')?.values;
    expect(update).toMatchObject({ payment_status: 'charged', payment_id: 'HOLD_1', hold_status: 'captured', amount_due: 0, payment_needed_since: null });
  });

  it('marks a declined order Payment Needed with the amount owed and starts the reminder ladder', async () => {
    fixtures.orders = { ...baseOrder };
    stubSquare({ '/payments': { status: 402, body: { errors: [{ code: 'CARD_DECLINED', detail: 'Card declined.' }] } } });

    const body = await (await intakePOST(intakeRequest())).json();
    expect(body.payment_status).toBe('failed');
    expect(body.warning).toContain('Payment Needed');
    const update = writes.find((w) => w.table === 'orders' && w.op === 'update' && w.values.status === 'weighed_itemized')?.values;
    expect(update).toMatchObject({ payment_status: 'failed', amount_due: body.total, payment_reminder_stage: 0 });
    expect(update?.payment_needed_since).toEqual(expect.any(String));
  });

  describe('alterations at intake (client 2026-10-06, Parts B-D)', () => {
    const HEM_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
    const SLEEVE_ID = 'aaaaaaaa-0000-4000-8000-000000000002';
    const alterations = [
      { id: HEM_ID, garment_type: 'hem_plain', quantity: 1, unit_price: 29.99, notes: 'Measurement: finished length 31 in', quote_status: 'none' },
      { id: SLEEVE_ID, garment_type: 'sleeve', quantity: 1, unit_price: 49.99, notes: 'Pinned: Garment is pinned; alter to the pins.', quote_status: 'pending' },
    ];
    const alterationIntake = (sleevePrice: number) =>
      intakePOST(
        new Request('http://localhost/api/intake', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            order_id: baseOrder.id,
            weight_lbs: 0,
            dry_clean_items: [],
            alteration_lines: [{ item_id: HEM_ID }, { item_id: SLEEVE_ID, confirmed_unit_price: sleevePrice }],
          }),
        })
      );
    const itemUpdate = (id: string) => writes.find((w) => w.table === 'order_items' && w.op === 'update' && (w.values as Row).subtotal !== undefined && JSON.stringify(w).includes('quote') === (id === SLEEVE_ID))?.values;

    it('validation example: a sleeve confirmed at $59.99 (within 25% of $49.99) is charged with the order', async () => {
      fixtures.orders = { ...baseOrder, express_tier: 'standard', promo_code: null, notes: null };
      fixtures.order_items = alterations as unknown as Row;
      stubSquare({ '/payments': { status: 200, body: { payment: { id: 'PAY_ALT', status: 'COMPLETED' } } } });
      const body = await (await alterationIntake(59.99)).json();
      // $29.99 hem + $59.99 sleeve = $89.98, + 3% fee + 8.25% tax
      const expected = calculateOrderFinancials({ subtotal: 89.98 });
      expect(body.total).toBe(expected.finalTotal);
      expect(body.quotes_awaiting_approval).toBe(0);
      expect(itemUpdate(SLEEVE_ID)).toMatchObject({ quote_status: 'within_band', unit_price: 59.99, subtotal: 59.99 });
      // The cleaning lines are replaced, but never the alteration lines
      expect(writes.some((w) => w.table === 'order_items' && w.op === 'insert' && JSON.stringify(w.values).includes('hem_plain'))).toBe(false);
    });

    it('sends a sleeve confirmed above $62.48 to the customer and charges only the rest', async () => {
      fixtures.orders = { ...baseOrder, express_tier: 'standard', promo_code: null, notes: null };
      fixtures.order_items = alterations as unknown as Row;
      stubSquare({ '/payments': { status: 200, body: { payment: { id: 'PAY_ALT2', status: 'COMPLETED' } } } });
      const body = await (await alterationIntake(70)).json();
      expect(body.total).toBe(calculateOrderFinancials({ subtotal: 29.99 }).finalTotal);
      expect(body.quotes_awaiting_approval).toBe(1);
      expect(body.warning).toContain('asked to approve');
      expect(itemUpdate(SLEEVE_ID)).toMatchObject({ quote_status: 'awaiting_approval', quoted_unit_price: 70, subtotal: 0, quote_reminder_stage: 0 });
    });

    it('refuses a confirmed price below the from-price', async () => {
      fixtures.orders = { ...baseOrder, express_tier: 'standard', promo_code: null, notes: null };
      fixtures.order_items = alterations as unknown as Row;
      stubSquare({});
      const res = await alterationIntake(40);
      expect(res.status).toBe(400);
      expect(squareCalls).toHaveLength(0);
    });
  });

  it('puts an order with no card on file on Payment Hold and never uses a test token', async () => {
    fixtures.orders = { ...baseOrder, square_customer_id: null, square_card_id: null, payment_id: 'cnon:old-token' };
    stubSquare({});

    const res = await intakePOST(intakeRequest());
    const body = await res.json();

    expect(body.payment_status).toBe('failed');
    expect(squareCalls).toHaveLength(0);
  });
});
