import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeDb, type FakeDb } from './helpers/fake-db';

// ---------------------------------------------------------------------------
// Phase 2, "Book with them" (docs/phase-2/data-model.md "Booking hand-off", AT-7, AT-8, AT-12,
// AT-17): the signed link, whose details it opens, what the booking does to the prospect, and
// that it never changes a price or stops a booking.
// ---------------------------------------------------------------------------
let db: FakeDb;
const who: { role: string | null; id: string } = { role: 'rep', id: '' };
const sw = { open: true };
const audit: Array<Record<string, unknown>> = [];
const emails: Array<{ to: string; subject: string; html: string }> = [];
const rpcArgs: Array<Record<string, unknown>> = [];
const fail = { linking: false, email: false };
const { reportErrorSpy } = vi.hoisted(() => ({ reportErrorSpy: vi.fn() }));

const admin = {
  from: (table: string) => {
    if (fail.linking && table === 'prospects') throw new Error('database down');
    return db.from(table);
  },
  rpc: async (fn: string, args: { p: { order: Record<string, unknown> } }) => {
    if (fn !== 'create_booking') return { data: null, error: null };
    rpcArgs.push(args.p);
    const order: Record<string, unknown> = { id: `99999999-0000-4000-8000-${String(rpcArgs.length).padStart(12, '0')}`, status: 'booked', ...args.p.order };
    (db.tables.orders ??= []).push(order);
    return { data: { ok: true, replay: false, order }, error: null };
  },
  auth: { admin: {} },
};
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => admin }));
const session = { authId: null as string | null };
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: session.authId ? { id: session.authId } : null } }) } }) }));
vi.mock('@/lib/supabase/auth-helpers', () => ({
  verifyApiAuth: async (roles: string[]) =>
    who.role && roles.includes(who.role)
      ? { customer: { id: who.id, role: who.role, email: 'a@example.com' } }
      : { errorResponse: new Response(JSON.stringify({ error: 'no' }), { status: who.role ? 403 : 401 }) },
}));
vi.mock('@/lib/sales-access', () => ({ salesClosedResponse: async () => (sw.open ? null : new Response(JSON.stringify({ error: 'Not found' }), { status: 404 })) }));
vi.mock('@/lib/audit-log', () => ({
  recordAdminAction: async (_s: unknown, entry: Record<string, unknown>) => {
    audit.push(entry);
    (db.tables.admin_audit_logs ??= []).push({ id: `a${audit.length}`, action: entry.action, target_id: entry.targetId, created_at: new Date().toISOString() });
  },
}));
const hits = new Map<string, number>();
vi.mock('@/lib/rate-limiter', () => ({
  checkRateLimitAsync: async (key: string, max: number) => {
    // Bookings here all come from one person; only the hand-off's own limits are counted
    if (!key.startsWith('lead-')) return { allowed: true, remaining: 9 };
    hits.set(key, (hits.get(key) ?? 0) + 1);
    return { allowed: hits.get(key)! <= max, remaining: 0 };
  },
  getClientIp: () => '127.0.0.1',
}));
vi.mock('@/lib/messaging', () => ({ messagingService: { dispatchStageNotification: async () => ({ success: true }) } }));
vi.mock('@/lib/messaging/contact', () => ({ sendContactMessage: async () => ({ ok: true }), sendSms: async () => ({ ok: true }) }));
vi.mock('@/lib/resend', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  sendEmail: async (m: { to: string; subject: string; html: string }) => (fail.email ? { success: false, error: 'down' } : (emails.push(m), { success: true })),
}));
vi.mock('@/lib/error-reporting', async (original) => ({ ...(await original<Record<string, unknown>>()), reportError: reportErrorSpy }));

const { leadToken, readLeadToken, associateCode, buildLeadEmail } = await import('@/lib/sales-handoff');
const { addDaysToDate, texasDate } = await import('@/lib/texas-time');
const handoff = await import('@/app/api/field/handoff/route');
const resolve = await import('@/app/api/field/handoff/resolve/route');
const bookings = await import('@/app/api/bookings/route');

const ADA = '11111111-1111-4111-8111-111111111111';
const BO = '22222222-2222-4222-8222-222222222222';
const P1 = '44444444-4444-4444-8444-444444444441';
const P2 = '44444444-4444-4444-8444-444444444442';
const P3 = '44444444-4444-4444-8444-444444444443';
const CLIENT = '9b9b9b9b-0000-4000-8000-000000000001';
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const EARLIER = '2026-01-01T12:00:00.000Z';

const json = (url: string, body: unknown) => new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const make = async (body: Record<string, unknown> = { prospect_id: P1 }) => {
  const res = await handoff.POST(json('https://x.test/api/field/handoff', body));
  return { status: res.status, data: await res.json() };
};
const open = async (token: unknown) => {
  const res = await resolve.POST(json('https://x.test/api/field/handoff/resolve', { token }));
  return { status: res.status, data: await res.json() };
};
const p1 = () => db.tables.prospects.find((p) => p.id === P1)!;

const monday = () => {
  let d = addDaysToDate(texasDate(), 2);
  while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 1) d = addDaysToDate(d, 1);
  return d;
};
const book = async (token: string | null | undefined, customer: Record<string, string> = {}, extra: Record<string, unknown> = {}) =>
  bookings.POST(
    json('http://localhost/api/bookings', {
      customer: { full_name: 'Maria Lopez', email: 'maria@example.com', phone: '(214) 555-0101', ...customer },
      address: { street: '1234 Elm St', city: 'Plano', state: 'TX', zip: '75093' },
      services: { type: 'wash_fold', dry_clean_items: [], estimated_weight_lbs: 20 },
      schedule: { pickup_date: monday(), pickup_window: 'morning', express_tier: 'standard', frequency: 'one_time' },
      pricing: { subtotal: 0, total: 0, promo_code: null },
      consents: { payment_terms: true },
      rep_code: '1D-W1-AA',
      ...(token === undefined ? {} : { lead_token: token }),
      ...extra,
    })
  );
const lastOrder = () => db.tables.orders.at(-1)!;

const seed = () => {
  db = fakeDb({
    app_settings: [{ key: 'sales_switch', value: { mode: 'on', testers: [] } }],
    customers: [
      { id: ADA, role: 'rep', full_name: 'Ada Associate', email: 'ada@example.com' },
      { id: BO, role: 'rep', full_name: 'Bo Associate', email: 'bo@example.com' },
    ],
    territories: [{ id: '1D', name: 'Plano' }],
    reps: [
      { code: '1D-W1-AA', territory_id: '1D', login_customer_id: ADA, kind: 'field', active: true },
      { code: '1D-W2-AA', territory_id: '1D', login_customer_id: ADA, kind: 'field', active: true },
      { code: '1D-W1-BO', territory_id: '1D', login_customer_id: BO, kind: 'field', active: true },
    ],
    prospects: [
      { id: P1, client_id: CLIENT, full_name: 'Maria Lopez', phone: '+12145550101', email: 'maria@example.com', street: '1234 Elm St', unit: null, zip: '75093', home_key: '1234 elm st|75093', stage: 'follow_up', owner_id: ADA, customer_id: null, merged_at: null, duplicate_of: null, created_at: EARLIER },
      { id: P2, client_id: 'other', full_name: 'Sam Bo', phone: '+12145550202', email: null, street: null, unit: null, zip: null, home_key: null, stage: 'new', owner_id: BO, customer_id: null, merged_at: null, duplicate_of: null, created_at: EARLIER },
    ],
    consent_records: [{ id: 'c1', prospect_id: P1, channel: 'email', granted: true, created_at: EARLIER }],
    follow_ups: [{ id: 'f1', prospect_id: P1, owner_id: ADA, status: 'open', channel: 'email', due_at: EARLIER }],
    contact_suppressions: [],
    sales_assignments: [],
    orders: [],
    admin_audit_logs: [],
  });
};

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-secret');
  vi.stubEnv('SQUARE_ACCESS_TOKEN', '');
  vi.stubEnv('SALES_EMAIL_POSTAL_ADDRESS', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  hits.clear();
  session.authId = null;
  who.role = 'rep';
  who.id = ADA;
  sw.open = true;
  fail.linking = false;
  fail.email = false;
  audit.length = emails.length = rpcArgs.length = 0;
  reportErrorSpy.mockClear();
  seed();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('The signed link', () => {
  it('works for 14 days and not a day more', () => {
    expect(readLeadToken(leadToken(P1, daysAgo(0)))).toBe(P1);
    const now = new Date('2027-01-20T18:00:00Z');
    expect(readLeadToken(leadToken(P1, new Date('2027-01-06T18:00:00Z')), now)).toBe(P1);
    expect(readLeadToken(leadToken(P1, new Date('2027-01-05T18:00:00Z')), now)).toBeNull();
  });
  it('is refused when anything in it is changed, or it was signed with another secret', () => {
    const [id, issued, sig] = leadToken(P1).split('.');
    for (const bad of [`${P2}.${issued}.${sig}`, `${id}.20990101.${sig}`, `${id}.${issued}.${'0'.repeat(32)}`, `${id}.${issued}`, '', 'x', null]) expect(readLeadToken(bad)).toBeNull();
    const token = leadToken(P1);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'another');
    expect(readLeadToken(token)).toBeNull();
  });
});

describe('Making the link', () => {
  it('is for associates only, and closed with the switch', async () => {
    for (const role of ['driver', 'intake_staff', 'customer', null]) {
      who.role = role;
      expect((await make()).status).toBe(role ? 403 : 401);
    }
    who.role = 'rep';
    sw.open = false;
    expect((await make()).status).toBe(404);
  });
  it('carries the associate’s code, and the token after "#" so no server log has it', async () => {
    const { status, data } = await make();
    expect(status).toBe(200);
    const url = new URL(data.path, 'https://x.test');
    expect(url.pathname + url.search).toBe('/book?rep=1D-W1-AA');
    expect(readLeadToken(new URLSearchParams(url.hash.slice(1)).get('lead'))).toBe(P1);
    expect(JSON.stringify(data)).not.toContain('maria');
  });
  it('uses the code on today’s plan, never one that isn’t theirs or is switched off', async () => {
    db.tables.sales_assignments = [{ associate_id: ADA, assignment_date: texasDate(), rep_code: '1D-W2-AA' }];
    expect(await associateCode(admin as never, ADA)).toBe('1D-W2-AA');
    db.tables.sales_assignments[0].rep_code = '1D-W1-BO';
    expect(await associateCode(admin as never, ADA)).toBe('1D-W1-AA');
    for (const r of db.tables.reps) r.active = false;
    expect((await make()).data.error).toMatch(/Ask the office/);
  });
  it('another associate’s prospect is simply not found (AT-12)', async () => {
    expect((await make({ prospect_id: P2 })).status).toBe(404);
    who.id = BO;
    expect((await make({ client_id: CLIENT })).status).toBe(404);
  });
  it('a prospect just saved on the phone is found by its client_id, also when merged into an earlier one', async () => {
    expect((await make({ client_id: CLIENT })).status).toBe(200);
    db.tables.prospects.push({ id: P3, client_id: 'c0c0c0c0-0000-4000-8000-000000000001', full_name: 'Maria', owner_id: ADA, stage: 'new', merged_at: EARLIER, duplicate_of: P1 });
    const { data } = await make({ client_id: 'c0c0c0c0-0000-4000-8000-000000000001' });
    expect(data.path).toContain(P1);
  });
  it('no link for a customer, or anyone not to be contacted', async () => {
    p1().stage = 'do_not_contact';
    expect((await make()).status).toBe(409);
    p1().stage = 'new';
    db.tables.contact_suppressions.push({ kind: 'phone', value: '+12145550101' });
    expect((await make()).status).toBe(409);
    db.tables.contact_suppressions = [];
    p1().customer_id = 'cust-1';
    expect((await make()).data.error).toMatch(/Already a First Eleven customer/);
  });
});

describe('Emailing the link', () => {
  const on = () => vi.stubEnv('SALES_EMAIL_POSTAL_ADDRESS', '1 Test St, Dallas, TX 75201');
  it('is off until the postal address is set', async () => {
    expect((await make()).data.can_email).toBe(false);
    expect((await make({ prospect_id: P1, email: true })).status).toBe(409);
    expect(emails).toHaveLength(0);
  });
  it('goes once a day, with the address and a way to unsubscribe, and is audit-logged', async () => {
    on();
    expect((await make()).data.can_email).toBe(true);
    expect((await make({ prospect_id: P1, email: true })).data).toEqual({ emailed: true });
    expect(emails[0].to).toBe('maria@example.com');
    expect(emails[0].html).toContain('1 Test St');
    expect(emails[0].html).toContain('Unsubscribe');
    expect(emails[0].html).toContain('#lead=');
    expect(audit).toEqual([expect.objectContaining({ action: 'lead_link_emailed', targetId: P1 })]);
    expect((await make({ prospect_id: P1, email: true })).status).toBe(409);
    expect(emails).toHaveLength(1);
  });
  it('never without consent, and a failed send says so and can be tried again', async () => {
    on();
    db.tables.consent_records.push({ id: 'c2', prospect_id: P1, channel: 'email', granted: false, created_at: '2026-02-01T00:00:00.000Z' });
    expect((await make({ prospect_id: P1, email: true })).status).toBe(409);
    db.tables.consent_records.pop();
    fail.email = true;
    expect((await make({ prospect_id: P1, email: true })).status).toBe(502);
    expect(audit).toHaveLength(0);
    // Within the minute: told to wait, never that it was sent. After it, it goes
    fail.email = false;
    expect((await make({ prospect_id: P1, email: true })).data.error).toMatch(/Wait a minute/);
    hits.clear();
    expect((await make({ prospect_id: P1, email: true })).data).toEqual({ emailed: true });
  });
  it('a name can’t put code into the email', () => {
    const { html } = buildLeadEmail({ name: '<img src=x>', associate: '<b>Ada', path: '/book', postalAddress: '<i>1' });
    expect(html).not.toMatch(/<img|<b>|<i>/);
  });
});

describe('Opening the link (AT-7, AT-8)', () => {
  it('fills in the person’s own details and nothing else about them', async () => {
    const { data } = await open(leadToken(P1));
    expect(data.prefill).toEqual({ full_name: 'Maria Lopez', phone: '+12145550101', email: 'maria@example.com', street: '1234 Elm St', unit: '', zip: '75093' });
  });
  it('gives the same empty answer for an old, altered or unknown link, a customer, and do not contact', async () => {
    for (const t of [leadToken(P1, daysAgo(16)), `${leadToken(P1)}0`, leadToken(P3), '', 7]) expect((await open(t)).data).toEqual({ prefill: null });
    p1().customer_id = 'cust-1';
    expect((await open(leadToken(P1))).data).toEqual({ prefill: null });
    p1().customer_id = null;
    p1().stage = 'do_not_contact';
    expect((await open(leadToken(P1))).data).toEqual({ prefill: null });
    p1().stage = 'new';
    db.tables.contact_suppressions.push({ kind: 'address', value: '1234 elm st|75093' });
    expect((await open(leadToken(P1))).data).toEqual({ prefill: null });
  });
  it('opens empty once the person has been erased, and no new link can be made', async () => {
    const token = leadToken(P1);
    Object.assign(p1(), { full_name: 'Deleted person', phone: null, email: null, street: null, home_key: null, erased_at: EARLIER });
    expect((await open(token)).data).toEqual((await open(leadToken(CLIENT))).data);
    expect((await make()).status).toBe(404);
  });

  it('one link opened over and over is stopped; other people on the same network are not', async () => {
    for (let i = 0; i < 20; i++) await open(leadToken(P1));
    expect((await open(leadToken(P1))).status).toBe(429);
    expect((await open(leadToken(P2))).data.prefill.full_name).toBe('Sam Bo');
  });
  it('answers 404 with the sales switch off (AT-17)', async () => {
    db.tables.app_settings = [];
    expect((await open(leadToken(P1))).status).toBe(404);
  });
});

describe('Booking from the link', () => {
  it('ties the order and the prospect together, and closes the follow-ups', async () => {
    expect((await book(leadToken(P1))).status).toBe(200);
    const customer = db.tables.customers.find((c) => c.email === 'maria@example.com')!;
    expect(lastOrder()).toMatchObject({ prospect_id: P1, rep_code: '1D-W1-AA', customer_id: customer.id });
    expect(p1()).toMatchObject({ stage: 'booked', customer_id: customer.id });
    expect(db.tables.follow_ups[0]).toMatchObject({ status: 'cancelled', outcome: 'booked' });
  });
  it('costs exactly the same as a booking without it', async () => {
    const strip = (p: Record<string, unknown>) => JSON.stringify(p, (k, v) => (['idempotency_key', 'customer_id', 'address_id', 'order_number', 'id', 'payment_terms_accepted_at'].includes(k) ? undefined : v));
    await book(undefined);
    const plain = { args: strip(rpcArgs[0]), intro: lastOrder().intro_discount };
    seed();
    await book(leadToken(P1));
    expect(plain.intro).toBe(15);
    expect(lastOrder().intro_discount).toBe(15);
    expect(strip(rpcArgs[1])).toBe(plain.args);
  });
  it('one matching detail is enough: they may change the other', async () => {
    await book(leadToken(P1), { email: 'new@example.com' });
    expect(p1().stage).toBe('booked');
    seed();
    await book(leadToken(P1), { phone: '2145550999' });
    expect(p1().stage).toBe('booked');
  });
  it('a passed-on link is a booking for the code, not the prospect', async () => {
    expect((await book(leadToken(P1), { full_name: 'Nina Next', email: 'nina@example.com', phone: '2145550777' })).status).toBe(200);
    expect(lastOrder()).toMatchObject({ rep_code: '1D-W1-AA' });
    expect(lastOrder().prospect_id).toBeUndefined();
    expect(p1()).toMatchObject({ stage: 'follow_up', customer_id: null });
    expect(db.tables.follow_ups[0].status).toBe('open');
  });
  it('signed in as someone else, the prospect’s details typed in don’t tie them to that account', async () => {
    db.tables.customers.push({ id: 'neighbour', auth_id: 'auth-n', role: 'customer', full_name: 'Nina Next', email: 'nina@example.com', phone: '+12145550777' });
    session.authId = 'auth-n';
    expect((await book(leadToken(P1))).status).toBe(200);
    expect(lastOrder().customer_id).toBe('neighbour');
    expect(lastOrder().prospect_id).toBeUndefined();
    expect(p1()).toMatchObject({ stage: 'follow_up', customer_id: null });
  });
  it('signed in as themselves, it counts', async () => {
    db.tables.customers.push({ id: 'maria', auth_id: 'auth-m', role: 'customer', full_name: 'Maria', email: 'Maria@example.com', phone: null });
    session.authId = 'auth-m';
    await book(leadToken(P1), { email: 'other@example.com', phone: '2145550888' });
    expect(p1()).toMatchObject({ stage: 'booked', customer_id: 'maria' });
  });
  it('a second booking from the same link is an ordinary order', async () => {
    await book(leadToken(P1));
    await book(leadToken(P1));
    expect(db.tables.orders.map((o) => o.prospect_id)).toEqual([P1, undefined]);
  });
  it('an old, altered or oversized link still books, by the code alone (AT-8)', async () => {
    for (const t of [leadToken(P1, daysAgo(16)), 'nonsense', 'x'.repeat(5000), null]) {
      expect((await book(t)).status).toBe(200);
      expect(lastOrder().rep_code).toBe('1D-W1-AA');
      expect(lastOrder().prospect_id).toBeUndefined();
    }
    expect(p1().stage).toBe('follow_up');
  });
  it('do not contact stays do not contact', async () => {
    p1().stage = 'do_not_contact';
    await book(leadToken(P1));
    expect(lastOrder().prospect_id).toBe(P1);
    expect(p1().stage).toBe('do_not_contact');
  });
  it('a prospect already linked to another customer is left alone', async () => {
    p1().customer_id = 'someone-else';
    await book(leadToken(P1));
    expect(lastOrder().prospect_id).toBeUndefined();
    expect(p1().customer_id).toBe('someone-else');
  });
  it('a failure while linking never loses the booking, and is reported', async () => {
    fail.linking = true;
    expect((await book(leadToken(P1))).status).toBe(200);
    expect(db.tables.orders).toHaveLength(1);
    expect(reportErrorSpy).toHaveBeenCalledWith('api/bookings', expect.anything(), expect.objectContaining({ details: expect.stringContaining('not linked to its prospect') }));
  });
});

it('the QR code is drawn on the phone, never by an outside service', () => {
  const src = readFileSync(join(__dirname, '../src/components/field/QrCode.tsx'), 'utf8');
  expect(src).toContain("import('qrcode-generator')");
  expect(src).not.toMatch(/https?:/);
});
