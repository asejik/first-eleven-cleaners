import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb, type FakeDb } from './helpers/fake-db';

// ---------------------------------------------------------------------------
// Phase 2, Follow-ups and Prospects (docs/phase-2/screens.md): the associate's follow-ups and
// outcomes (AT-1), Do not contact (AT-5), only their own (AT-12), saved once however often the
// phone re-sends (AT-9), and the manager's team view and reassigning (AT-13, AT-16, AT-17).
// ---------------------------------------------------------------------------
let db: FakeDb;
const who: { role: string | null; id: string } = { role: 'rep', id: '' };
const sw = { open: true };
const audit: Array<Record<string, unknown>> = [];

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
vi.mock('@/lib/audit-log', () => ({ recordAdminAction: async (_s: unknown, entry: Record<string, unknown>) => void audit.push(entry) }));

const { texasDate, addDaysToDate } = await import('@/lib/texas-time');
const { followUpDueAt } = await import('@/lib/sales-contact');
const followUps = await import('@/app/api/field/follow-ups/route');
const actions = await import('@/app/api/field/prospect-actions/route');
const myProspects = await import('@/app/api/field/prospects/route');
const team = await import('@/app/api/sales/follow-ups/route');
const today = await import('@/app/api/field/today/route');

const ADA = '11111111-1111-4111-8111-111111111111';
const BO = '22222222-2222-4222-8222-222222222222';
const MANAGER = '33333333-3333-4333-8333-333333333333';
const P1 = '44444444-4444-4444-8444-444444444441';
const P2 = '44444444-4444-4444-8444-444444444442';
const F1 = '55555555-5555-4555-8555-555555555551';
const F2 = '55555555-5555-4555-8555-555555555552';
const date = texasDate();
const uuid = (n: number) => `9b9b9b9b-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EARLIER = '2026-01-01T12:00:00.000Z';

const json = (url: string, body: unknown) => new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const outcome = (over: Record<string, unknown> = {}) => followUps.POST(json('https://x.test/api/field/follow-ups', { client_id: uuid(1), follow_up_id: F1, outcome: 'reached', ...over }));
const action = (over: Record<string, unknown>) => actions.POST(json('https://x.test/api/field/prospect-actions', { client_id: uuid(2), prospect_id: P1, ...over }));
const list = async () => (await (await followUps.GET(new Request('https://x.test/api/field/follow-ups'))).json()).followUps as Array<{ id: string; prospect: Record<string, unknown> }>;
const rows = (t: string) => db.tables[t] ?? [];
const p1 = () => rows('prospects').find((p) => p.id === P1)!;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
  who.role = 'rep';
  who.id = ADA;
  sw.open = true;
  audit.length = 0;
  db = fakeDb(
    {
      customers: [
        { id: ADA, role: 'rep', full_name: 'Ada Associate' },
        { id: BO, role: 'rep', full_name: 'Bo Associate' },
        { id: MANAGER, role: 'sales_manager', full_name: 'Meg Manager' },
        { id: 'cust-1', role: 'customer', full_name: 'Carla Customer' },
      ],
      prospects: [
        { id: P1, full_name: 'Maria Lopez', phone: '+12145550101', email: 'maria@example.com', street: '1234 Elm St', unit: null, zip: '75093', home_key: '1234 elm st|75093', stage: 'follow_up', interest: null, owner_id: ADA, merged_at: null, created_at: EARLIER },
        { id: P2, full_name: 'Sam Bo', phone: '+12145550202', email: null, street: null, unit: null, zip: null, home_key: null, stage: 'follow_up', interest: null, owner_id: BO, merged_at: null, created_at: EARLIER },
      ],
      consent_records: [
        { id: 'c1', prospect_id: P1, channel: 'phone', granted: true, created_at: EARLIER },
        { id: 'c2', prospect_id: P1, channel: 'email', granted: false, created_at: EARLIER },
        { id: 'c3', prospect_id: P2, channel: 'phone', granted: true, created_at: EARLIER },
      ],
      follow_ups: [
        { id: F1, client_id: uuid(90), prospect_id: P1, owner_id: ADA, due_at: followUpDueAt(date), channel: 'phone', status: 'open', created_at: EARLIER },
        { id: F2, client_id: uuid(91), prospect_id: P2, owner_id: BO, due_at: followUpDueAt(addDaysToDate(date, -2)), channel: 'phone', status: 'open', created_at: EARLIER },
      ],
      contact_suppressions: [],
      sales_assignments: [],
      sales_visits: [],
    },
    { follow_ups: [['client_id']], contact_suppressions: [['kind', 'value']] }
  );
});
afterEach(() => vi.unstubAllEnvs());

describe('Who can see and record follow-ups', () => {
  it('a driver, intake staff, a customer or a signed-out visitor is refused; with the switch closed nothing answers', async () => {
    for (const role of ['driver', 'intake_staff', 'customer', null]) {
      who.role = role;
      expect((await followUps.GET(new Request('https://x.test/api/field/follow-ups'))).status).toBe(role ? 403 : 401);
      expect((await outcome()).status).toBe(role ? 403 : 401);
      expect((await action({ action: 'do_not_contact' })).status).toBe(role ? 403 : 401);
      expect((await team.GET(new Request('https://x.test/api/sales/follow-ups'))).status).toBe(role ? 403 : 401);
    }
    who.role = 'rep';
    expect((await team.GET(new Request('https://x.test/api/sales/follow-ups'))).status).toBe(403);
    sw.open = false;
    expect((await followUps.GET(new Request('https://x.test/api/field/follow-ups'))).status).toBe(404);
    expect(rows('follow_ups').every((f) => f.status === 'open')).toBe(true);
  });

  it('an associate sees only their own follow-ups, with only what the channel needs (AT-1, AT-12)', async () => {
    const mine = await list();
    expect(mine.map((f) => f.id)).toEqual([F1]);
    expect(mine[0].prospect).toMatchObject({ full_name: 'Maria Lopez', phone: '+12145550101', email: null, address: null });
  });

  it('another associate’s follow-up or prospect is refused, and nothing changes', async () => {
    expect((await outcome({ follow_up_id: F2 })).status).toBe(409);
    expect((await action({ prospect_id: P2, action: 'do_not_contact' })).status).toBe(409);
    expect((await myProspects.GET(new Request(`https://x.test/api/field/prospects?id=${P2}`))).status).toBe(404);
    expect(rows('follow_ups').find((f) => f.id === F2)!.status).toBe('open');
    expect(rows('prospects').find((p) => p.id === P2)!.stage).toBe('follow_up');
  });

  it('Today counts follow-ups due today and overdue', async () => {
    rows('follow_ups').push({ id: 'f-late', client_id: uuid(92), prospect_id: P1, owner_id: ADA, due_at: followUpDueAt(addDaysToDate(date, -3)), channel: 'visit', status: 'open', created_at: EARLIER });
    rows('follow_ups').push({ id: 'f-later', client_id: uuid(93), prospect_id: P1, owner_id: ADA, due_at: followUpDueAt(addDaysToDate(date, 3)), channel: 'phone', status: 'open', created_at: EARLIER });
    const body = await (await today.GET(new Request('https://x.test/api/field/today'))).json();
    expect(body.followUpsDue).toBe(2);
  });
});

describe('Who never shows as due (AT-5)', () => {
  it('a follow-up by a channel whose consent was withdrawn, or for anyone on the do-not-contact list, is not listed', async () => {
    rows('consent_records').push({ id: 'c9', prospect_id: P1, channel: 'phone', granted: false, created_at: new Date().toISOString() });
    expect(await list()).toEqual([]);
    rows('consent_records').push({ id: 'c10', prospect_id: P1, channel: 'phone', granted: true, created_at: new Date(Date.now() + 1000).toISOString() });
    expect(await list()).toHaveLength(1);
    rows('contact_suppressions').push({ kind: 'address', value: '1234 elm st|75093', reason: 'do_not_knock', source: 'field_visit' });
    expect(await list()).toEqual([]);
  });

  it('the manager’s team list leaves them out too', async () => {
    rows('contact_suppressions').push({ kind: 'phone', value: '+12145550202', reason: 'opt_out', source: 'staff' });
    who.role = 'sales_manager';
    who.id = MANAGER;
    const body = await (await team.GET(new Request('https://x.test/api/sales/follow-ups'))).json();
    expect(body.followUps.map((f: { id: string }) => f.id)).toEqual([F1]);
    expect(body.followUps[0]).toMatchObject({ owner_name: 'Ada Associate', prospect: { full_name: 'Maria Lopez' } });
  });
});

describe('Outcomes', () => {
  it('Reached: closed, and with nothing else planned the prospect is back to Contacted; a re-send changes nothing', async () => {
    expect((await outcome({ note: 'Wants a quote' })).status).toBe(200);
    expect(rows('follow_ups').find((f) => f.id === F1)).toMatchObject({ status: 'done', outcome: 'reached: Wants a quote' });
    expect(p1().stage).toBe('contacted');
    const again = await (await outcome({ note: 'Wants a quote' })).json();
    expect(again).toMatchObject({ saved: true, already: true });
  });

  it('Booked moves the prospect to Booked', async () => {
    await outcome({ outcome: 'booked' });
    expect(p1().stage).toBe('booked');
  });

  it('Not interested closes the prospect and every other open follow-up, without the do-not-contact list', async () => {
    rows('follow_ups').push({ id: 'f-2nd', client_id: uuid(94), prospect_id: P1, owner_id: ADA, due_at: followUpDueAt(addDaysToDate(date, 5)), channel: 'visit', status: 'open', created_at: EARLIER });
    await outcome({ outcome: 'not_interested' });
    expect(p1().stage).toBe('not_interested');
    expect(rows('follow_ups').filter((f) => f.prospect_id === P1).map((f) => f.status)).toEqual(['done', 'cancelled']);
    expect(rows('contact_suppressions')).toEqual([]);
  });

  it('No answer: the next try is set first, once, then this one is closed', async () => {
    const next = addDaysToDate(date, 2);
    expect((await outcome({ outcome: 'no_answer' })).status).toBe(400);
    await outcome({ outcome: 'no_answer', next_date: next });
    await outcome({ outcome: 'no_answer', next_date: next });
    const mine = rows('follow_ups').filter((f) => f.prospect_id === P1);
    expect(mine.map((f) => f.status)).toEqual(['done', 'open']);
    expect(mine[1]).toMatchObject({ client_id: uuid(1), channel: 'phone', owner_id: ADA, due_at: followUpDueAt(next) });
  });

  it('No answer with a day too far ahead: this one closes, the associate is told no new one was set', async () => {
    const body = await (await outcome({ outcome: 'no_answer', next_date: addDaysToDate(date, 90) })).json();
    expect(body.notice).toMatch(/No follow-up set/);
    expect(rows('follow_ups').filter((f) => f.prospect_id === P1)).toHaveLength(1);
  });
});

describe('Do not contact (consent-and-privacy.md "Opting out", AT-5)', () => {
  const expectStopped = () => {
    expect(p1().stage).toBe('do_not_contact');
    const withdrawals = rows('consent_records').filter((c) => c.prospect_id === P1 && c.granted === false && c.captured_by === ADA);
    expect(withdrawals.map((c) => c.channel).sort()).toEqual(['email', 'phone', 'sms']);
    expect(withdrawals.every((c) => c.method === 'in_person' && c.wording_version)).toBe(true);
    expect(rows('contact_suppressions').map((s) => `${s.kind}:${s.value}`).sort()).toEqual(['address:1234 elm st|75093', 'email:maria@example.com', 'phone:+12145550101']);
    expect(rows('follow_ups').filter((f) => f.prospect_id === P1).every((f) => f.status !== 'open')).toBe(true);
  };

  it('from a follow-up: every channel withdrawn, phone, email and address listed, follow-ups closed; a re-send adds nothing', async () => {
    await outcome({ outcome: 'do_not_contact' });
    expectStopped();
    const count = rows('consent_records').length;
    await outcome({ outcome: 'do_not_contact' });
    expect(rows('consent_records')).toHaveLength(count);
    expect(rows('contact_suppressions')).toHaveLength(3);
  });

  it('from the prospect: the same, and the address then shows "Do not knock" to everyone', async () => {
    await action({ action: 'do_not_contact' });
    expectStopped();
    const detail = await (await myProspects.GET(new Request(`https://x.test/api/field/prospects?id=${P1}`))).json();
    expect(detail.prospect).toMatchObject({ do_not_contact: true, stage: 'do_not_contact' });
    expect(await list()).toEqual([]);
    // A new follow-up can't be set any more
    const res = await (await action({ client_id: uuid(3), action: 'add_follow_up', date: addDaysToDate(date, 1), channel: 'phone' })).json();
    expect(res.notice).toBe('No follow-up set: this person is not to be contacted.');
    expect(rows('follow_ups').filter((f) => f.status === 'open' && f.prospect_id === P1)).toHaveLength(0);
  });
});

describe('My prospects (screens.md "Prospects")', () => {
  it('lists only the associate’s own, with the next follow-up; the detail shows current consent', async () => {
    const body = await (await myProspects.GET(new Request('https://x.test/api/field/prospects'))).json();
    expect(body.prospects.map((p: { id: string }) => p.id)).toEqual([P1]);
    expect(body.prospects[0].next_follow_up).toMatchObject({ channel: 'phone' });
    const detail = await (await myProspects.GET(new Request(`https://x.test/api/field/prospects?id=${P1}`))).json();
    expect(detail.prospect).toMatchObject({ consent: { phone: true, email: false }, do_not_contact: false });
    expect(detail.prospect).not.toHaveProperty('owner_id');
    expect(detail.followUps).toHaveLength(1);
  });

  it('searches by name in the database', async () => {
    const hit = await (await myProspects.GET(new Request('https://x.test/api/field/prospects?q=lopez'))).json();
    const miss = await (await myProspects.GET(new Request('https://x.test/api/field/prospects?q=sam'))).json();
    expect(hit.prospects).toHaveLength(1);
    expect(miss.prospects).toHaveLength(0);
  });

  it('the list marks anyone on the do-not-contact list, and shows no phone or email', async () => {
    rows('contact_suppressions').push({ kind: 'email', value: 'maria@example.com', reason: 'opt_out', source: 'staff' });
    const body = await (await myProspects.GET(new Request('https://x.test/api/field/prospects'))).json();
    expect(body.prospects.find((x: { id: string }) => x.id === P1).do_not_contact).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/example\.com|\+1214|home_key/);
  });

  it('Add a follow-up: only by a channel they agreed to, once per client_id', async () => {
    const no = await (await action({ action: 'add_follow_up', date: addDaysToDate(date, 1), channel: 'email' })).json();
    expect(no.notice).toBe('No follow-up set: they didn’t agree to that.');
    const ok = await (await action({ client_id: uuid(4), action: 'add_follow_up', date: addDaysToDate(date, 1), channel: 'visit' })).json();
    await action({ client_id: uuid(4), action: 'add_follow_up', date: addDaysToDate(date, 1), channel: 'visit' });
    expect(ok.notice).toBe('Follow-up set.');
    expect(rows('follow_ups').filter((f) => f.channel === 'visit')).toHaveLength(1);
  });
});

describe('Manager: passing a follow-up to another associate (AT-16)', () => {
  beforeEach(() => {
    who.role = 'sales_manager';
    who.id = MANAGER;
  });
  const reassign = (body: Record<string, unknown>) => team.POST(json('https://x.test/api/sales/follow-ups', { action: 'reassign', follow_up_id: F1, owner_id: BO, ...body }));

  it('the prospect and its open follow-ups move, and it is audit-logged; the old associate no longer sees them', async () => {
    rows('follow_ups').push({ id: 'f-done', client_id: uuid(95), prospect_id: P1, owner_id: ADA, due_at: EARLIER, channel: 'phone', status: 'done', created_at: EARLIER });
    expect((await reassign({})).status).toBe(200);
    expect(p1().owner_id).toBe(BO);
    expect(rows('follow_ups').find((f) => f.id === F1)!.owner_id).toBe(BO);
    expect(rows('follow_ups').find((f) => f.id === 'f-done')!.owner_id).toBe(ADA);
    expect(audit).toEqual([expect.objectContaining({ action: 'sales.follow_up.reassign', targetId: P1, details: expect.objectContaining({ from: ADA, to: BO }) })]);
    who.role = 'rep';
    who.id = ADA;
    expect(await list()).toEqual([]);
    expect((await outcome()).status).toBe(409);
  });

  it('only to an associate, and only an open follow-up', async () => {
    expect((await reassign({ owner_id: MANAGER })).status).toBe(400);
    expect((await reassign({ owner_id: 'cust-1' })).status).toBe(400);
    rows('follow_ups').find((f) => f.id === F1)!.status = 'done';
    expect((await reassign({})).status).toBe(409);
    expect(audit).toEqual([]);
  });

  it('an associate can’t reassign', async () => {
    who.role = 'rep';
    expect((await reassign({})).status).toBe(403);
  });
});

describe('Review fixes: half-finished outcomes, blocked follow-ups', () => {
  it('Booked closes the prospect’s other open follow-ups too', async () => {
    rows('follow_ups').push({ id: 'f-2nd', client_id: uuid(96), prospect_id: P1, owner_id: ADA, due_at: followUpDueAt(addDaysToDate(date, 5)), channel: 'visit', status: 'open', created_at: EARLIER });
    await outcome({ outcome: 'booked' });
    expect(rows('follow_ups').filter((f) => f.prospect_id === P1).map((f) => f.status)).toEqual(['done', 'cancelled']);
  });

  it('a first try that closed the follow-up but stopped before the stage: the re-send finishes it', async () => {
    rows('follow_ups').find((f) => f.id === F1)!.status = 'done';
    rows('follow_ups').find((f) => f.id === F1)!.outcome = 'not_interested';
    rows('follow_ups').push({ id: 'f-2nd', client_id: uuid(97), prospect_id: P1, owner_id: ADA, due_at: followUpDueAt(addDaysToDate(date, 5)), channel: 'visit', status: 'open', created_at: EARLIER });
    expect(await (await outcome({ outcome: 'not_interested' })).json()).toMatchObject({ already: true });
    expect(p1().stage).toBe('not_interested');
    expect(rows('follow_ups').find((f) => f.id === 'f-2nd')!.status).toBe('cancelled');
  });

  it('a booking queued for a follow-up already closed another way still counts', async () => {
    rows('follow_ups').find((f) => f.id === F1)!.status = 'cancelled';
    await outcome({ outcome: 'booked' });
    expect(p1().stage).toBe('booked');
  });

  it('follow-ups for someone not to be contacted are closed when found; missing consent only hides them', async () => {
    rows('consent_records').push({ id: 'c9', prospect_id: P1, channel: 'phone', granted: false, created_at: new Date().toISOString() });
    expect(await list()).toEqual([]);
    expect(rows('follow_ups').find((f) => f.id === F1)!.status).toBe('open');
    rows('contact_suppressions').push({ kind: 'email', value: 'maria@example.com', reason: 'opt_out', source: 'staff' });
    expect(await list()).toEqual([]);
    expect(rows('follow_ups').find((f) => f.id === F1)).toMatchObject({ status: 'cancelled', outcome: 'not_contactable' });
  });

  it('overdue follow-ups from more than 60 days ago aren’t listed', async () => {
    rows('follow_ups').find((f) => f.id === F1)!.due_at = followUpDueAt(addDaysToDate(date, -61));
    expect(await list()).toEqual([]);
  });
});


describe('Something done offline that arrives after the person was erased', () => {
  beforeEach(() => {
    Object.assign(p1(), { full_name: 'Deleted person', phone: null, email: null, street: null, home_key: null, erased_at: EARLIER });
    Object.assign(rows('follow_ups')[0], { status: 'cancelled', outcome: 'erased' });
  });

  it('is refused with the reason, so a "do not contact" is never reported as done, and nothing is written', async () => {
    const tries = [action({ action: 'do_not_contact' }), action({ action: 'add_follow_up', date: addDaysToDate(date, 1), channel: 'visit' }), outcome({ outcome: 'do_not_contact' }), outcome({ outcome: 'reached', note: 'call her husband' })];
    for (const res of await Promise.all(tries)) {
      expect(res.status).toBe(409);
      expect((await res.json()).error).toContain('details were deleted');
    }
    // Passed to someone else before it was erased, and taken by Ada: the same answer
    p1().owner_id = BO;
    rows('consent_records')[0].captured_by = ADA;
    const passedOn = await action({ action: 'do_not_contact' });
    expect((await passedOn.json()).error).toContain('details were deleted');
    expect(p1().stage).toBe('follow_up');
    expect(rows('contact_suppressions')).toHaveLength(0);
    expect(rows('follow_ups')).toHaveLength(2);
    expect(rows('follow_ups')[0].outcome).toBe('erased');
  });
});
