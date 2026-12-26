import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb, type FakeDb } from './helpers/fake-db';

// ---------------------------------------------------------------------------
// Phase 2, New prospect: consent per channel (AT-3), duplicates caught without showing anyone
// else's data (AT-4), the do-not-contact list (AT-5), saved once however often the phone
// re-sends (AT-9), and who can see what (AT-12, AT-13, AT-17).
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

const { texasDate, addDaysToDate, texasDayStartUtc } = await import('@/lib/texas-time');
const { CONSENT_SENTENCE, CONSENT_VERSION, CONSENT_WORDINGS, followUpChannels } = await import('@/lib/sales-prospects');
const prospects = await import('@/app/api/field/prospects/route');
const list = await import('@/app/api/sales/prospects/route');

const ADA = '11111111-1111-4111-8111-111111111111';
const BO = '22222222-2222-4222-8222-222222222222';
const MANAGER = '33333333-3333-4333-8333-333333333333';
const date = texasDate();
const uuid = (n: number) => `9b9b9b9b-0000-4000-8000-${String(n).padStart(12, '0')}`;

const post = (body: unknown) =>
  prospects.POST(new Request('https://x.test/api/field/prospects', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));
const prospect = (over: Record<string, unknown> = {}) => ({
  client_id: uuid(1),
  full_name: 'Maria Lopez',
  phone: '(214) 555-0101',
  email: 'Maria@Example.com',
  street: '1234 Elm St',
  unit: null,
  zip: '75093',
  interest: 'dry_cleaning',
  consent: { phone: true, email: true },
  consent_version: CONSENT_VERSION,
  follow_up: null,
  ...over,
});
const getList = (query = '') => list.GET(new Request(`https://x.test/api/sales/prospects${query}`));
const rowsOf = (table: string) => db.tables[table] ?? [];

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
  who.role = 'rep';
  who.id = ADA;
  sw.open = true;
  sw.mode = 'on';
  db = fakeDb(
    {
      territory_zips: [{ zip: '75093', territory_id: 'P1' }],
      sales_assignments: [{ id: 'plan-ada', associate_id: ADA, assignment_date: date, territory_id: 'P1', neighbourhood_id: null, rep_code: 'P1-W1-AB' }],
      reps: [{ code: 'P1-W1-AB', login_customer_id: ADA, active: true }],
      customers: [
        { id: 'cust-1', role: 'customer', full_name: 'Carla Customer', phone: '+12145550199', email: 'carla@example.com' },
        { id: ADA, role: 'rep', full_name: 'Ada Associate', phone: null, email: 'ada@example.com' },
        { id: BO, role: 'rep', full_name: 'Bo Associate', phone: null, email: 'bo@example.com' },
      ],
      prospects: [],
      consent_records: [],
      follow_ups: [],
      sales_visits: [],
      contact_suppressions: [],
    },
    { prospects: [['client_id']], follow_ups: [['client_id']], sales_visits: [['client_id']] }
  );
});
afterEach(() => vi.unstubAllEnvs());

describe('Who can register prospects and see the list', () => {
  it('a driver, intake staff, a customer or a signed-out visitor is refused, and nothing is saved', async () => {
    for (const role of ['driver', 'intake_staff', 'customer', null]) {
      who.role = role;
      expect((await post(prospect())).status).toBe(role ? 403 : 401);
      expect((await getList()).status).toBe(role ? 403 : 401);
    }
    expect(rowsOf('prospects')).toHaveLength(0);
  });

  it('an associate can register but not see the team list (AT-12); with the switch closed, nothing answers (AT-17)', async () => {
    expect((await getList()).status).toBe(403);
    sw.open = false;
    expect((await post(prospect())).status).toBe(404);
    who.role = 'sales_manager';
    expect((await getList()).status).toBe(404);
    expect(rowsOf('prospects')).toHaveLength(0);
  });
});

describe('Saving a prospect with consent (AT-3)', () => {
  it('"call" and "email" ticked: two consent records with the wording version, the associate and the time', async () => {
    const res = await post(prospect());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ saved: true, notice: 'Prospect saved.' });
    const [p] = rowsOf('prospects');
    expect(p).toMatchObject({ full_name: 'Maria Lopez', phone: '+12145550101', email: 'maria@example.com', territory_id: 'P1', stage: 'new', owner_id: ADA, rep_code: 'P1-W1-AB', home_key: expect.any(String), is_test: false });
    expect(rowsOf('consent_records')).toEqual([
      expect.objectContaining({ prospect_id: p.id, channel: 'phone', granted: true, wording_version: CONSENT_VERSION, method: 'in_person', captured_by: ADA, purpose: 'marketing' }),
      expect.objectContaining({ prospect_id: p.id, channel: 'email', granted: true, wording_version: CONSENT_VERSION, method: 'in_person', captured_by: ADA }),
    ]);
    expect(rowsOf('consent_records').every((c) => typeof c.created_at === 'string')).toBe(true);
  });

  it('the approved wording is on screen, and the draft stays on file under its own version', () => {
    expect(CONSENT_VERSION).toBe('2027-01.2');
    expect(CONSENT_SENTENCE).toBe(
      'By ticking a box, you agree that First Eleven Cleaners may contact you by that method, at the number or email you gave us, about our service and offers. Consent is not a condition of purchase. You can opt out at any time by telling us, replying STOP to a text, or using the unsubscribe link in any email.'
    );
    expect(CONSENT_WORDINGS['2027-01']).toBe(
      'By ticking a box, you agree that First Eleven Cleaners may contact you by that method about our service and offers. Consent is not required to buy. You can opt out at any time by telling us, replying STOP to a text, or using the unsubscribe link in any email.'
    );
  });

  it('records the wording the person saw: a prospect saved on an older screen keeps the older version', async () => {
    const older = prospect({ consent_version: undefined }); // left out of the JSON
    expect((await post(older)).status).toBe(200);
    expect(rowsOf('consent_records').map((c) => c.wording_version)).toEqual(['2027-01', '2027-01']);
    // Sent again after the wording changed: still once, still the older version
    expect((await post(older)).status).toBe(200);
    expect(rowsOf('consent_records').map((c) => c.wording_version)).toEqual(['2027-01', '2027-01']);
  });

  it('refuses a wording version that doesn’t exist', async () => {
    expect((await post(prospect({ consent_version: 'made-up' }))).status).toBe(400);
    expect(rowsOf('consent_records')).toHaveLength(0);
  });

  it('no box ticked: saved, the "no" is recorded, and no follow-up can be scheduled on any channel', async () => {
    const tomorrow = addDaysToDate(date, 1);
    for (const [n, channel] of [[2, 'phone'], [3, 'email']] as const) {
      const res = await post(prospect({ client_id: uuid(n), email: `p${n}@example.com`, phone: `214555010${n}`, consent: { phone: false, email: false }, follow_up: { date: tomorrow, channel } }));
      expect(res.status).toBe(200);
    }
    expect(rowsOf('prospects')).toHaveLength(2);
    expect(rowsOf('consent_records').every((c) => c.granted === false)).toBe(true);
    expect(rowsOf('follow_ups')).toHaveLength(0);
    // The form offers only a return visit, and only because there's an address
    expect(followUpChannels({ phone: '+1', email: 'a@b.co', street: '1 Elm St', consent: { phone: false, email: false } })).toEqual(['visit']);
    expect(followUpChannels({ phone: '+1', email: null, street: null, consent: { phone: true, email: true } })).toEqual(['phone']);
  });

  it('a follow-up on a channel they agreed to: 9 AM Dallas on that day, and the prospect moves to Follow-up', async () => {
    const day = addDaysToDate(date, 3);
    const res = await post(prospect({ consent: { phone: true, email: false }, follow_up: { date: day, channel: 'phone' } }));
    expect((await res.json()).notice).toBe('Prospect saved.');
    const [f] = rowsOf('follow_ups');
    expect(f).toMatchObject({ prospect_id: rowsOf('prospects')[0].id, owner_id: ADA, channel: 'phone', due_at: new Date(Date.parse(texasDayStartUtc(day)) + 9 * 3_600_000).toISOString() });
    expect(rowsOf('prospects')[0].stage).toBe('follow_up');
  });

  it('a follow-up in the past or too far ahead is not set, and says why; the prospect is still saved', async () => {
    const res = await post(prospect({ follow_up: { date: addDaysToDate(date, 90), channel: 'email' } }));
    expect((await res.json()).notice).toContain('No follow-up set');
    expect(rowsOf('prospects')).toHaveLength(1);
    expect(rowsOf('follow_ups')).toHaveLength(0);
  });

  it('needs a name and a mobile number or an email; a bad number or address is refused', async () => {
    expect((await post(prospect({ phone: null, email: null }))).status).toBe(400);
    expect((await post(prospect({ full_name: 'M' }))).status).toBe(400);
    expect((await post(prospect({ phone: '12' }))).status).toBe(400);
    expect((await post(prospect({ street: 'Elm' }))).status).toBe(400);
    expect(rowsOf('prospects')).toHaveLength(0);
    // Email only, no address: fine
    expect((await post(prospect({ phone: null, street: null, zip: null }))).status).toBe(200);
  });

  it('re-sent by the phone: saved once, consent recorded once; the visit it came from is linked', async () => {
    db.tables.sales_visits.push({ id: 'v1', client_id: uuid(50), associate_id: ADA, prospect_id: null });
    const body = prospect({ visit_client_id: uuid(50), follow_up: { date: addDaysToDate(date, 2), channel: 'email' } });
    expect((await post(body)).status).toBe(200);
    const again = await post(body);
    expect(await again.json()).toMatchObject({ saved: true, already: true });
    expect(rowsOf('prospects')).toHaveLength(1);
    expect(rowsOf('consent_records')).toHaveLength(2);
    expect(rowsOf('follow_ups')).toHaveLength(1);
    expect(db.tables.sales_visits[0].prospect_id).toBe(rowsOf('prospects')[0].id);
  });

  it('queued under another login on this phone: it waits (401); another associate’s client_id is refused (409)', async () => {
    expect((await post(prospect({ owner_id: BO }))).status).toBe(401);
    expect((await post(prospect())).status).toBe(200);
    who.id = BO;
    expect((await post(prospect())).status).toBe(409);
    expect(rowsOf('prospects')).toHaveLength(1);
  });

  it('during the field test, prospects are marked as test records', async () => {
    sw.mode = 'field_test';
    await post(prospect());
    expect(rowsOf('prospects')[0].is_test).toBe(true);
  });
});

describe('Duplicates (AT-4)', () => {
  it('an existing customer: saved as Customer and linked, and the associate sees only "Already a First Eleven customer"', async () => {
    const res = await post(prospect({ phone: '214.555.0199', email: null, follow_up: { date: addDaysToDate(date, 1), channel: 'phone' } }));
    const body = await res.json();
    expect(body.notice).toBe('Already a First Eleven customer.');
    expect(JSON.stringify(body)).not.toMatch(/Carla|cust-1|carla@/);
    expect(rowsOf('prospects')[0]).toMatchObject({ stage: 'customer', customer_id: 'cust-1' });
    expect(rowsOf('follow_ups')).toHaveLength(0);
  });

  it('a customer found by email, whatever its case', async () => {
    const body = await (await post(prospect({ phone: null, email: 'CARLA@example.com' }))).json();
    expect(body.notice).toBe('Already a First Eleven customer.');
  });

  it("the associate's own prospect: merged into it, consent and follow-up added there, and missing details filled in", async () => {
    await post(prospect({ email: null }));
    const first = rowsOf('prospects')[0];
    const res = await post(prospect({ client_id: uuid(2), phone: '2145550101', email: 'maria.new@example.com', consent: { phone: false, email: true }, follow_up: { date: addDaysToDate(date, 2), channel: 'email' } }));
    expect((await res.json()).notice).toBe('Already in your prospects: added to them.');
    const second = rowsOf('prospects')[1];
    expect(second).toMatchObject({ duplicate_of: first.id, merged_at: expect.any(String) });
    expect(first.email).toBe('maria.new@example.com');
    expect(rowsOf('consent_records').filter((c) => c.prospect_id === first.id).map((c) => `${c.channel}:${c.granted}`)).toEqual(['phone:true', 'email:true']);
    expect(rowsOf('follow_ups')).toEqual([expect.objectContaining({ prospect_id: first.id, channel: 'email' })]);
  });

  it("another associate's prospect: saved and flagged for the manager, and the associate is told nothing about it", async () => {
    who.id = BO;
    await post(prospect({ full_name: 'Maria L (Bo)', phone: null, email: 'bo-has-her@example.com' }));
    who.id = ADA;
    const res = await post(prospect({ client_id: uuid(2), phone: null, email: 'other@example.com' })); // same household
    const body = await res.json();
    expect(body.notice).toBe('Prospect saved.');
    expect(JSON.stringify(body)).not.toMatch(/Bo|bo-has-her/);
    const bos = rowsOf('prospects')[0];
    expect(rowsOf('prospects')[1]).toMatchObject({ owner_id: ADA, duplicate_of: bos.id, merged_at: null });
  });

  it('on the do-not-contact list: saved as Do not contact, and no follow-up even with consent (AT-5)', async () => {
    db.tables.contact_suppressions.push({ kind: 'phone', value: '+12145550101', reason: 'opt_out', source: 'sms_stop' });
    const res = await post(prospect({ follow_up: { date: addDaysToDate(date, 1), channel: 'phone' } }));
    expect((await res.json()).notice).toContain('not to be contacted');
    expect(rowsOf('prospects')[0].stage).toBe('do_not_contact');
    expect(rowsOf('follow_ups')).toHaveLength(0);
  });
});

describe('The team list in the Sales Command Center', () => {
  it('shows consent per channel (the newest record), the associate, the next follow-up and the duplicate flag; merged rows are left out', async () => {
    await post(prospect({ email: null, consent: { phone: true, email: false }, follow_up: { date: addDaysToDate(date, 2), channel: 'phone' } }));
    await post(prospect({ client_id: uuid(2), phone: '2145550101', email: null, consent: { phone: false, email: false } })); // merged: an unticked box withdraws nothing
    who.id = BO;
    await post(prospect({ client_id: uuid(3), full_name: 'Neighbour', phone: null, email: 'n@example.com', street: '1234 Elm St' }));
    who.role = 'sales_manager';
    who.id = MANAGER;
    const body = await (await getList()).json();
    expect(body.prospects).toHaveLength(2);
    const maria = body.prospects.find((p: { full_name: string }) => p.full_name === 'Maria Lopez');
    expect(maria).toMatchObject({ owner_name: 'Ada Associate', duplicate: false, stage: 'follow_up', next_follow_up: { channel: 'phone' } });
    expect(maria.consent.phone).toMatchObject({ granted: true, version: CONSENT_VERSION });
    expect(maria.consent.email).toBeNull();
    const neighbour = body.prospects.find((p: { full_name: string }) => p.full_name === 'Neighbour');
    expect(neighbour).toMatchObject({ owner_name: 'Bo Associate', duplicate: true });
    // Search and stage filter
    expect((await (await getList('?q=neigh')).json()).prospects).toHaveLength(1);
    expect((await (await getList('?q=555-0101')).json()).prospects).toHaveLength(1);
    expect((await (await getList('?stage=follow_up')).json()).prospects).toHaveLength(1);
  });
});

describe('Review fixes: the right person, nothing lost half way', () => {
  it('the same household alone (a spouse) is never merged: their own prospect, with their own consent, flagged', async () => {
    await post(prospect({ full_name: 'Jane Doe', phone: '2145550111', email: null, consent: { phone: true, email: false } }));
    const res = await post(prospect({ client_id: uuid(2), full_name: 'John Doe', phone: '2145550222', email: null, consent: { phone: true, email: false } }));
    expect((await res.json()).notice).toBe('Prospect saved.');
    const [jane, john] = rowsOf('prospects');
    expect(john).toMatchObject({ full_name: 'John Doe', phone: '+12145550222', merged_at: null, duplicate_of: jane.id });
    expect(jane.phone).toBe('+12145550111');
    expect(rowsOf('consent_records').map((c) => `${c.prospect_id === john.id ? 'john' : 'jane'}:${c.channel}:${c.granted}`)).toEqual(['jane:phone:true', 'john:phone:true']);
  });

  it('the same phone but a different email: not merged, so the email tick is never filed against an address they didn’t give', async () => {
    await post(prospect({ email: 'first@example.com' }));
    await post(prospect({ client_id: uuid(2), email: 'second@example.com', consent: { phone: false, email: true } }));
    const [first, second] = rowsOf('prospects');
    expect(second).toMatchObject({ merged_at: null, duplicate_of: first.id, email: 'second@example.com' });
    expect(rowsOf('consent_records').filter((c) => c.prospect_id === first.id && c.channel === 'email').map((c) => c.granted)).toEqual([true]);
  });

  it('on the do-not-contact list: the associate is told not to knock', async () => {
    db.tables.contact_suppressions.push({ kind: 'address', value: 'x', reason: 'do_not_knock', source: 'field_visit' });
    const { homeKey } = await import('@/lib/home-key');
    db.tables.contact_suppressions[0].value = homeKey({ street: '1234 Elm St', unit: null, zip: '75093' });
    const body = await (await post(prospect())).json();
    expect(body.notice).toBe('Saved, but do not knock: this person or address is on the do-not-contact list.');
  });

  it('a save that stopped after the prospect but before its consent: the re-send writes the consent, once', async () => {
    const body = prospect();
    await post(body);
    // As if the consent insert had failed and the clean-up had failed too
    db.tables.consent_records = [];
    await post(body);
    await post(body);
    expect(rowsOf('prospects')).toHaveLength(1);
    expect(rowsOf('consent_records').map((c) => c.channel)).toEqual(['phone', 'email']);
  });

  it('a follow-up queued offline is checked against the day it was saved on the phone', async () => {
    const yesterday = addDaysToDate(date, -1);
    const savedYesterday = new Date(Date.parse(texasDayStartUtc(yesterday)) + 15 * 3_600_000).toISOString();
    const res = await post(prospect({ recorded_at: savedYesterday, follow_up: { date: yesterday, channel: 'phone' } }));
    expect((await res.json()).notice).toBe('Prospect saved.');
    expect(rowsOf('follow_ups')).toHaveLength(1);
  });

  it('a re-send moves the stage on even when the follow-up was already saved', async () => {
    const body = prospect({ follow_up: { date: addDaysToDate(date, 2), channel: 'phone' } });
    await post(body);
    rowsOf('prospects')[0].stage = 'new'; // as if the stage update had failed
    await post(body);
    expect(rowsOf('follow_ups')).toHaveLength(1);
    expect(rowsOf('prospects')[0].stage).toBe('follow_up');
  });

  it('the team list searches in the database and ignores anything that could change the filter', async () => {
    await post(prospect());
    who.role = 'sales_manager';
    who.id = MANAGER;
    expect((await (await getList('?q=lopez')).json()).prospects).toHaveLength(1);
    expect((await (await getList('?q=' + encodeURIComponent('elm st'))).json()).prospects).toHaveLength(1);
    expect((await getList('?q=' + encodeURIComponent('x),stage.eq.new,(full_name'))).status).toBe(200);
  });
});

describe('Erased people (privacy requests and the 18 months)', () => {
  const erase = (row: Record<string, unknown>) =>
    Object.assign(row, { full_name: 'Deleted person', phone: null, email: null, street: null, unit: null, home_key: null, interest: null, erased_at: '2026-12-24T12:00:00Z' });

  it('a late re-send from the phone is accepted, so it leaves the queue, and brings nothing back', async () => {
    await post(prospect());
    erase(rowsOf('prospects')[0]);
    const consents = rowsOf('consent_records').length;
    const res = await post(prospect({ follow_up: { date: addDaysToDate(date, 1), channel: 'phone' } }));
    expect(res.status).toBeLessThan(300);
    expect(rowsOf('prospects')).toHaveLength(1);
    expect(rowsOf('prospects')[0]).toMatchObject({ full_name: 'Deleted person', phone: null, email: null });
    expect(rowsOf('consent_records')).toHaveLength(consents);
    expect(rowsOf('follow_ups')).toHaveLength(0);
  });

  it('is in neither the associate’s prospects nor the team list', async () => {
    await post(prospect());
    const id = String(rowsOf('prospects')[0].id);
    const mine = async (q = '') => prospects.GET(new Request(`https://x.test/api/field/prospects${q}`));
    expect(JSON.stringify(await (await mine()).json())).toContain(id);
    erase(rowsOf('prospects')[0]);
    expect(JSON.stringify(await (await mine()).json())).not.toContain(id);
    expect((await mine(`?id=${id}`)).status).toBe(404);
    who.role = 'sales_manager';
    who.id = MANAGER;
    expect(JSON.stringify(await (await getList()).json())).not.toContain(id);
  });
});
