import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Phase 2 (docs/phase-2/deployment.md, AT-17): every sales screen and API sits behind a switch in
// Mission Control: off, field test (the owner and named staff) or on. Closed means "not found".
// ---------------------------------------------------------------------------
const db: { setting: unknown; error: unknown; saved: unknown[] } = { setting: null, error: null, saved: [] };
const audit = vi.fn();
const auth: { role: string; id: string } = { role: 'admin', id: 'owner-1' };

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            table === 'customers'
              ? { data: session.customer, error: null }
              : { data: db.setting === null ? null : { value: db.setting }, error: db.error },
        }),
      }),
      upsert: async (row: unknown) => {
        db.saved.push(row);
        return { error: null };
      },
    }),
  }),
}));
vi.mock('@/lib/supabase/auth-helpers', () => ({
  verifyApiAuth: async (roles: string[]) =>
    roles.includes(auth.role)
      ? { customer: { id: auth.id, role: auth.role, email: 'owner@example.com' } }
      : { errorResponse: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) },
}));
const session: { user: { id: string } | null; customer: { id: string; role: string } | null } = { user: null, customer: null };
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: session.user } }) } }),
}));
vi.mock('@/lib/audit-log', () => ({ recordAdminAction: (...a: unknown[]) => audit(...a) }));

const { salesOpenFor, getSalesSwitch, DEFAULT_SALES_SWITCH } = await import('@/lib/sales-switch');
const { salesClosedResponse, canOpenSalesPage } = await import('@/lib/sales-access');
const route = await import('@/app/api/mission-control/sales-switch/route');

const put = (body: unknown) =>
  route.PUT(new Request('https://x.test/api/mission-control/sales-switch', { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }));

const TESTER = '7a1f5e3c-1111-4c3a-9d55-0123456789ab';

describe('The sales switch', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
    db.setting = null;
    db.error = null;
    db.saved = [];
    audit.mockReset();
    auth.role = 'admin';
    auth.id = 'owner-1';
  });
  afterEach(() => vi.unstubAllEnvs());

  it('off: nobody, the owner included', () => {
    const off = { mode: 'off' as const, testers: ['m1'] };
    for (const role of ['admin', 'sales_manager', 'rep']) expect(salesOpenFor(off, { id: 'm1', role })).toBe(false);
  });

  it('field test: the owner and the named staff only', () => {
    const test = { mode: 'field_test' as const, testers: ['m1', 'r1'] };
    expect(salesOpenFor(test, { id: 'owner', role: 'admin' })).toBe(true);
    expect(salesOpenFor(test, { id: 'm1', role: 'sales_manager' })).toBe(true);
    expect(salesOpenFor(test, { id: 'r1', role: 'rep' })).toBe(true);
    expect(salesOpenFor(test, { id: 'r2', role: 'rep' })).toBe(false);
    expect(salesOpenFor(test, { id: 'm2', role: 'sales_manager' })).toBe(false);
  });

  it('on: owner, managers and reps; never drivers, intake or customers, even if listed', () => {
    const on = { mode: 'on' as const, testers: ['d1'] };
    for (const role of ['admin', 'sales_manager', 'rep']) expect(salesOpenFor(on, { id: 'x', role })).toBe(true);
    for (const role of ['driver', 'intake_staff', 'customer', null]) expect(salesOpenFor(on, { id: 'd1', role })).toBe(false);
  });

  it('reads as off when the setting is missing, unreadable or nonsense', async () => {
    const { createAdminClient } = await import('@/lib/supabase/admin');
    const supabase = createAdminClient();
    expect(await getSalesSwitch(supabase)).toEqual(DEFAULT_SALES_SWITCH);
    db.setting = { mode: 'on' };
    db.error = { message: 'down' };
    expect((await getSalesSwitch(supabase)).mode).toBe('off');
    db.error = null;
    db.setting = { mode: 'everyone', testers: 'all' };
    expect(await getSalesSwitch(supabase)).toEqual({ mode: 'off', testers: [] });
    db.setting = { mode: 'field_test', testers: ['a', 3, null] };
    expect(await getSalesSwitch(supabase)).toEqual({ mode: 'field_test', testers: ['a'] });
  });

  it('a closed sales API answers 404; an open one lets the call through', async () => {
    db.setting = { mode: 'field_test', testers: ['m1'] };
    expect(await salesClosedResponse({ id: 'm1', role: 'sales_manager' })).toBeNull();
    expect((await salesClosedResponse({ id: 'm2', role: 'sales_manager' }))?.status).toBe(404);
    expect((await salesClosedResponse(null))?.status).toBe(404);
    db.setting = { mode: 'off', testers: [] };
    expect((await salesClosedResponse({ id: 'owner', role: 'admin' }))?.status).toBe(404);
  });

  it('only the owner can read or change it, and each change is audit-logged', async () => {
    for (const role of ['sales_manager', 'rep', 'driver']) {
      auth.role = role;
      expect((await route.GET(new Request('https://x.test/api/mission-control/sales-switch'))).status).toBe(403);
      expect((await put({ mode: 'on', testers: [] })).status).toBe(403);
    }
    expect(db.saved).toHaveLength(0);

    auth.role = 'admin';
    const res = await put({ mode: 'field_test', testers: [TESTER, TESTER] });
    expect(res.status).toBe(200);
    expect(db.saved[0]).toMatchObject({ key: 'sales_switch', value: { mode: 'field_test', testers: [TESTER] } });
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'sales_switch.update', details: { mode: 'field_test', testers: [TESTER] } }));
  });

  it('refuses an unknown position or a tester that is not an id', async () => {
    expect((await put({ mode: 'everyone', testers: [] })).status).toBe(400);
    expect((await put({ mode: 'on', testers: ['not-an-id'] })).status).toBe(400);
    expect(db.saved).toHaveLength(0);
  });

  it('the Sales Command Center page opens only when the switch is open to the signed-in staff member', async () => {
    session.user = null;
    session.customer = null;
    db.setting = { mode: 'on', testers: [] };
    expect(await canOpenSalesPage()).toBe(false);
    session.user = { id: 'auth-1' };
    session.customer = { id: 'm1', role: 'sales_manager' };
    expect(await canOpenSalesPage()).toBe(true);
    db.setting = { mode: 'field_test', testers: ['someone-else'] };
    expect(await canOpenSalesPage()).toBe(false);
    session.customer = { id: 'owner', role: 'admin' };
    expect(await canOpenSalesPage()).toBe(true);
    db.setting = { mode: 'off', testers: [] };
    expect(await canOpenSalesPage()).toBe(false);
  });
});
