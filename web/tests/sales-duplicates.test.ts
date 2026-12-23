import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb, type FakeDb } from './helpers/fake-db';

// ---------------------------------------------------------------------------
// Phase 2, slice 7: a manager merges or clears possible duplicates (AT-4), exports prospects to
// CSV, both audit-logged (AT-16); and nothing an associate sent late is lost or misfiled after a
// merge. The merge itself is SQL (merge_prospects, 20261223): here, how it's called and reported.
// ---------------------------------------------------------------------------
type RpcAnswer = { data: unknown; error: unknown };
let db: FakeDb & { rpc: (name: string, args: Record<string, unknown>) => Promise<RpcAnswer> };
let rpcAnswer: RpcAnswer;
const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
const who: { role: string | null; id: string } = { role: 'sales_manager', id: '' };
const sw = { open: true };

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }));
vi.mock('@/lib/supabase/auth-helpers', () => ({
  verifyApiAuth: async (roles: string[]) =>
    who.role && roles.includes(who.role)
      ? { customer: { id: who.id, role: who.role, email: 'm@example.com' } }
      : { errorResponse: new Response('{}', { status: who.role ? 403 : 401 }) },
}));
vi.mock('@/lib/sales-access', () => ({ salesClosedResponse: async () => (sw.open ? null : new Response('{}', { status: 404 })) }));
vi.mock('@/lib/sales-switch', () => ({ getSalesSwitch: async () => ({ mode: 'on', testers: [] }) }));

const duplicates = await import('@/app/api/sales/duplicates/route');
const list = await import('@/app/api/sales/prospects/route');
const actions = await import('@/app/api/field/prospect-actions/route');
const followUps = await import('@/app/api/field/follow-ups/route');
const field = await import('@/app/api/field/prospects/route');
const materials = await import('@/app/api/field/materials/route');
const { STARTER_BAG_ID } = await import('@/lib/sales-materials');
const { addDaysToDate, texasDate } = await import('@/lib/texas-time');
const { CONSENT_VERSION } = await import('@/lib/sales-prospects');
const { csvCell } = await import('@/lib/csv');

const ADA = '11111111-1111-4111-8111-111111111111';
const BO = '22222222-2222-4222-8222-222222222222';
const CY = '66666666-6666-4666-8666-666666666666';
const MANAGER = '33333333-3333-4333-8333-333333333333';
const P1 = '44444444-4444-4444-8444-444444444441';
const P2 = '44444444-4444-4444-8444-444444444442';
const P3 = '44444444-4444-4444-8444-444444444443';
const F1 = '55555555-5555-4555-8555-555555555551';
const uuid = (n: number) => `9b9b9b9b-0000-4000-8000-${String(n).padStart(12, '0')}`;

const json = (body: unknown) => new Request('https://x.test/api', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const pair = (id = P2) => duplicates.GET(new Request(`https://x.test/api/sales/duplicates?id=${id}`));
const act = (body: unknown) => duplicates.POST(json(body));
const merge = () => act({ action: 'merge', keep_id: P1, remove_id: P2 });
const getList = (q = '') => list.GET(new Request(`https://x.test/api/sales/prospects${q}`));
const rows = (t: string) => db.tables[t] ?? [];
const row = (id: string) => rows('prospects').find((p) => p.id === id)!;
const person = (over: Record<string, unknown>) => ({
  full_name: 'X', phone: null, email: null, street: null, unit: null, zip: null, home_key: null, territory_id: null, stage: 'new', interest: null, source: 'door',
  owner_id: ADA, rep_code: null, customer_id: null, duplicate_of: null, merged_at: null, merged_by: null, is_test: false, ...over,
});

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
  who.role = 'sales_manager';
  who.id = MANAGER;
  sw.open = true;
  rpcCalls.length = 0;
  rpcAnswer = { data: { status: 'merged', stage: 'follow_up', visits: 1, from: BO, kept_owner: ADA }, error: null };
  const base = fakeDb(
    {
      customers: [
        { id: ADA, role: 'rep', full_name: 'Ada Associate' },
        { id: BO, role: 'rep', full_name: 'Bo Associate' },
        { id: CY, role: 'rep', full_name: 'Cy Associate' },
      ],
      prospects: [
        person({ id: P1, full_name: 'Maria Lopez', phone: '+12145550101', email: 'maria@example.com', street: '1234 Elm St', zip: '75093', home_key: 'elm', stage: 'follow_up', created_at: '2026-12-01T12:00:00.000Z' }),
        person({ id: P2, full_name: 'M. Lopez', phone: '+12145550101', street: '1234 Elm St', zip: '75093', home_key: 'elm', owner_id: BO, duplicate_of: P1, created_at: '2026-12-02T12:00:00.000Z' }),
        person({ id: P3, full_name: '=HYPERLINK("x")', phone: '+12145550303', email: 'no@example.com', street: '9 Oak, Unit "B"', zip: '75093', stage: 'do_not_contact', owner_id: BO, created_at: '2026-12-03T12:00:00.000Z' }),
      ],
      consent_records: [
        { id: 'c1', prospect_id: P1, channel: 'phone', granted: true, wording_version: 'v1', captured_by: ADA, created_at: '2026-12-01T12:00:00.000Z' },
        { id: 'c2', prospect_id: P2, channel: 'phone', granted: false, wording_version: 'v1', captured_by: BO, created_at: '2026-12-02T12:00:00.000Z' },
        { id: 'c3', prospect_id: P3, channel: 'phone', granted: true, wording_version: 'v1', captured_by: BO, created_at: '2026-12-03T12:00:00.000Z' },
      ],
      follow_ups: [{ id: F1, client_id: uuid(90), prospect_id: P1, owner_id: ADA, due_at: '2026-12-30T15:00:00.000Z', channel: 'phone', status: 'open', created_at: '2026-12-01T12:00:00.000Z' }],
      sales_visits: [{ id: 'v1', prospect_id: P2 }],
      material_issues: [],
      sales_materials: [{ id: '5b000000-0000-4000-8000-000000000001', name: 'Starter bag', active: true }],
      orders: [],
      contact_suppressions: [],
      admin_audit_logs: [],
    },
    { contact_suppressions: [['kind', 'value']], prospects: [['client_id']], follow_ups: [['client_id']] }
  );
  db = Object.assign(base, {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return rpcAnswer;
    },
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('Who can merge and export', () => {
  it('associates and everyone else are refused; with the switch closed, nothing answers', async () => {
    for (const role of ['rep', 'driver', 'intake_staff', 'customer', null]) {
      who.role = role;
      for (const res of [await pair(), await merge(), await getList('?format=csv')]) expect(res.status).toBe(role ? 403 : 401);
    }
    who.role = 'admin';
    sw.open = false;
    for (const res of [await pair(), await merge(), await getList('?format=csv')]) expect(res.status).toBe(404);
    expect(rpcCalls).toHaveLength(0);
    expect(rows('admin_audit_logs')).toHaveLength(0);
  });
});

describe('Possible duplicates (AT-4)', () => {
  it('shows both records, the first registered first, why they matched, and what hangs on each', async () => {
    const body = await (await pair()).json();
    expect(body).toMatchObject({ flagged_id: P2, matches: ['phone', 'household'], blocked: null });
    expect(body.records.map((r: { id: string }) => r.id)).toEqual([P1, P2]);
    expect(body.records[0]).toMatchObject({ owner_name: 'Ada Associate', consent: { phone: { granted: true } }, counts: { visits: 0, follow_ups: 1 }, do_not_contact: false });
    expect(body.records[1]).toMatchObject({ owner_name: 'Bo Associate', consent: { phone: { granted: false } }, counts: { visits: 1 } });
  });

  it('two different customers, or a field-test record with a real one: says why before anyone tries', async () => {
    row(P2).is_test = true;
    expect((await (await pair()).json()).blocked).toContain('field-test');
    Object.assign(row(P2), { is_test: false, customer_id: 'a' });
    row(P1).customer_id = 'b';
    expect((await (await pair()).json()).blocked).toContain('two different customers');
  });

  it('an unflagged, merged or unknown prospect has nothing to review', async () => {
    expect((await pair(P1)).status).toBe(404);
    expect((await pair('nope')).status).toBe(404);
    row(P1).merged_at = '2026-12-04T00:00:00.000Z';
    expect((await pair(P2)).status).toBe(404);
  });

  it('merges in one database call that also writes the audit log (AT-16), so it passes who is merging', async () => {
    expect((await merge()).status).toBe(200);
    expect(rpcCalls).toEqual([{ name: 'merge_prospects', args: { p_keep: P1, p_remove: P2, p_by: MANAGER, p_by_email: 'm@example.com', p_ip: expect.any(String), p_wording_version: CONSENT_VERSION } }]);
  });

  it('a refusal is explained; a repeat of a finished merge is fine; a database error is an error', async () => {
    rpcAnswer = { data: { status: 'refused', reason: 'two_customers' }, error: null };
    const res = await merge();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('two different customers');
    rpcAnswer = { data: { status: 'already' }, error: null };
    expect((await merge()).status).toBe(200);
    rpcAnswer = { data: null, error: { message: 'boom' } };
    expect((await merge()).status).toBe(500);
  });

  it('"Not a duplicate" clears the flag once, and is logged', async () => {
    const clear = () => act({ action: 'not_duplicate', prospect_id: P2, other_id: P1 });
    expect((await clear()).status).toBe(200);
    expect(row(P2).duplicate_of).toBeNull();
    expect((await clear()).status).toBe(409);
    expect(rows('admin_audit_logs')).toEqual([expect.objectContaining({ action: 'sales.prospect.not_duplicate', target_id: P2, details: { other_id: P1 } })]);
  });

  it('the list can show possible duplicates only', async () => {
    expect((await (await getList('?duplicates=1')).json()).prospects.map((p: { id: string }) => p.id)).toEqual([P2]);
  });
});

describe('CSV export', () => {
  const lines = async (q = '') => {
    const res = await getList(`?format=csv${q}`);
    expect(res.status).toBe(200);
    // text() drops the byte-order mark, so it's checked on the bytes
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    return new TextDecoder().decode(bytes).trimEnd().split('\r\n');
  };

  it('has the right columns, phones a spreadsheet reads as text, and consent per channel', async () => {
    const [head, ...body] = await lines();
    expect(head).toBe('Name,Phone,Email,Street,Unit,ZIP,Territory,Stage,Do not contact,Interest,May call,May email,Associate,Rep code,Next follow-up,Follow-up by,Possible duplicate,Field test,Added');
    expect(body).toHaveLength(3);
    expect(body[2]).toBe('Maria Lopez,(214) 555-0101,maria@example.com,1234 Elm St,,75093,,Follow-up,No,,Yes,Not asked,Ada Associate,,2026-12-30,Call,No,No,2026-12-01');
    expect(body[1]).toContain(',No,Not asked,Bo Associate,,,,Yes,No,');
  });

  it('someone not to be contacted has no phone or email in the file, and typed-in text never runs as a formula', async () => {
    const dnc = (await lines())[1];
    expect(dnc.startsWith(`"'=HYPERLINK(""x"")",,,"9 Oak, Unit ""B""",`)).toBe(true);
    expect(dnc).toContain(',Do not contact,Yes,,No,No,');
    expect(dnc).not.toContain('555');
    db.tables.contact_suppressions = [{ kind: 'phone', value: '+12145550101' }];
    expect((await lines()).join('\n')).not.toContain('555-0101');
  });

  it('holds every match, not only the first 500 or 1,000, and follows the search and filters', async () => {
    for (let i = 0; i < 1100; i++) rows('prospects').push(person({ id: `z${String(i).padStart(4, '0')}`, full_name: `Zed ${i}`, email: `z${i}@example.com`, created_at: '2026-11-01T12:00:00.000Z' }));
    const body = (await lines('&q=Zed')).slice(1);
    expect(new Set(body).size).toBe(1100);
    expect(await lines('&stage=do_not_contact')).toHaveLength(2);
    expect(await lines('&duplicates=1')).toHaveLength(2);
    expect((await (await getList()).json())).toMatchObject({ limited: true });
  });

  it('is audit-logged with the filters and the number of rows, not the names (AT-16)', async () => {
    await lines('&q=lopez&stage=new');
    expect(rows('admin_audit_logs')).toEqual([expect.objectContaining({ action: 'sales.prospects.export', admin_id: MANAGER, details: expect.objectContaining({ rows: 1, searched: true, stage: 'new' }) })]);
    // What was searched for is often a name, and the audit log can't be edited
    expect(JSON.stringify(rows('admin_audit_logs'))).not.toMatch(/lopez/i);
  });

  it('cells: quotes, line breaks and anything like a formula', () => {
    expect([csvCell('a'), csvCell(5), csvCell('a,b'), csvCell('a\rb'), csvCell('+1'), csvCell(' =1'), csvCell('\t@x')]).toEqual(['a', '5', '"a,b"', '"a\rb"', `"'+1"`, `"' =1"`, `"'\t@x"`]);
  });
});

describe('Sent late by an associate, after a merge or a hand-over', () => {
  const dnc = (id: string) => actions.POST(json({ client_id: uuid(1), action: 'do_not_contact', prospect_id: id }));
  const mergedAway = () => Object.assign(row(P2), { merged_at: '2026-12-04T00:00:00.000Z', merged_by: MANAGER });
  beforeEach(() => {
    who.role = 'rep';
    who.id = BO;
  });

  it('"Do not contact" on their merged prospect covers the record that was kept, and both sets of details', async () => {
    mergedAway();
    row(P2).phone = '+12145550999';
    expect((await dnc(P2)).status).toBe(200);
    expect(row(P1).stage).toBe('do_not_contact');
    expect(rows('contact_suppressions').map((s) => s.value).sort()).toEqual(['+12145550101', '+12145550999', 'elm', 'maria@example.com']);
    expect(rows('follow_ups')[0].status).toBe('cancelled');
  });

  it('"Do not contact" still counts after a manager passed the prospect on, by the audit log', async () => {
    db.tables.consent_records = [];
    expect((await dnc(P1)).status).toBe(409);
    expect(row(P1).stage).toBe('follow_up');
    rows('admin_audit_logs').push({ id: 'a1', target_type: 'prospect', target_id: P1, action: 'sales.follow_up.reassign', details: { from: BO, to: ADA } });
    expect((await dnc(P1)).status).toBe(200);
    expect(row(P1).stage).toBe('do_not_contact');
  });

  it('the same from a follow-up that moved; any other outcome is still refused', async () => {
    mergedAway();
    const send = (outcome: string) => followUps.POST(json({ client_id: uuid(2), follow_up_id: F1, outcome }));
    expect((await send('booked')).status).toBe(409);
    expect(row(P1).stage).toBe('follow_up');
    expect((await send('do_not_contact')).status).toBe(200);
    expect(row(P1).stage).toBe('do_not_contact');
  });

  it('an associate who never had the prospect changes nothing (AT-12)', async () => {
    who.id = CY;
    for (const id of [P1, P2, uuid(77)]) expect((await dnc(id)).status).toBe(409);
    expect(rows('contact_suppressions')).toHaveLength(0);
  });

  it('"Do not contact" from a follow-up that was passed on and then merged: still theirs, by the merged record’s log', async () => {
    who.id = CY;
    mergedAway();
    rows('admin_audit_logs').push({ id: 'a2', target_type: 'prospect', target_id: P2, action: 'sales.follow_up.reassign', details: { from: CY, to: BO } });
    expect((await followUps.POST(json({ client_id: uuid(3), follow_up_id: F1, outcome: 'do_not_contact' }))).status).toBe(200);
    expect(row(P1).stage).toBe('do_not_contact');
  });

  it('two of their own merged: a queued follow-up or starter bag goes to the one that was kept', async () => {
    mergedAway();
    Object.assign(row(P1), { owner_id: BO });
    const res = await actions.POST(json({ client_id: uuid(4), action: 'add_follow_up', prospect_id: P2, date: addDaysToDate(texasDate(), 1), channel: 'visit' }));
    expect(res.status).toBe(200);
    expect(rows('follow_ups').at(-1)).toMatchObject({ prospect_id: P1, owner_id: BO });
    expect((await materials.POST(json({ client_id: uuid(6), material_id: STARTER_BAG_ID, quantity: 1, prospect_id: P2 }))).status).toBe(200);
    expect(rows('material_issues')).toEqual([expect.objectContaining({ prospect_id: P1 })]);
  });

  it('a repeat the phone re-sends adds nothing once the prospect it was added to is merged or someone else’s', async () => {
    const resend = () =>
      field.POST(json({ client_id: uuid(5), full_name: 'Maria', phone: '2145550101', email: 'x@example.com', consent: { phone: true, email: true }, follow_up: { date: addDaysToDate(texasDate(), 1), channel: 'phone' } }));
    const repeat = person({ id: P3, client_id: uuid(5), owner_id: BO, duplicate_of: P1, merged_at: '2026-12-03T12:00:00.000Z', created_at: '2026-12-03T12:00:00.000Z' });
    db.tables.prospects = [row(P1), repeat];
    // P1 is Ada's: it was passed on, or Bo's own was merged into it and this row now points there
    const before = JSON.stringify([row(P1), rows('consent_records'), rows('follow_ups')]);
    expect(await (await resend()).json()).toEqual({ saved: true, already: true, notice: 'Prospect saved.' });
    expect(JSON.stringify([row(P1), rows('consent_records'), rows('follow_ups')])).toBe(before);
    // Still Bo's own: finished as before
    row(P1).owner_id = BO;
    expect((await (await resend()).json()).notice).toContain('Already in your prospects');
    expect(rows('follow_ups')).toHaveLength(2);
  });

  it('a match merged away while the new one is being saved: flagged against the record that was kept', async () => {
    who.id = ADA;
    const real = db.from;
    let merged = false;
    db.from = ((t: string) => {
      const q = real(t);
      if (t !== 'prospects') return q;
      const insert = q.insert.bind(q);
      // The manager's merge lands just as this row goes in
      q.insert = (r) => {
        if (!merged) Object.assign(row(P1), { merged_at: '2026-12-04T00:00:00.000Z', merged_by: MANAGER, duplicate_of: P2 });
        merged = true;
        return insert(r);
      };
      return q;
    }) as typeof db.from;
    expect((await field.POST(json({ client_id: uuid(8), full_name: 'Maria', phone: '2145550101', consent: { phone: true, email: false } }))).status).toBe(200);
    const saved = rows('prospects').at(-1)!;
    expect(saved).toMatchObject({ duplicate_of: P2, merged_at: null });
    expect(rows('consent_records').at(-1)).toMatchObject({ prospect_id: saved.id, granted: true });
  });

  it('a re-sent prospect that a manager merged adds nothing to the kept record, and doesn’t say so', async () => {
    mergedAway();
    Object.assign(row(P2), { client_id: uuid(5) });
    const before = JSON.stringify([row(P1), rows('consent_records'), rows('follow_ups')]);
    const res = await field.POST(
      json({ client_id: uuid(5), full_name: 'M. Lopez', phone: '2145550999', email: 'new@example.com', consent: { phone: true, email: true }, interest: 'household', follow_up: { date: '2026-12-31', channel: 'phone' } })
    );
    expect(await res.json()).toEqual({ saved: true, already: true, notice: 'Prospect saved.' });
    expect(JSON.stringify([row(P1), rows('consent_records'), rows('follow_ups')])).toBe(before);
  });
});
