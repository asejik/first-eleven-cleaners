import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;
const { state } = vi.hoisted(() => ({
  state: {
    existingCustomer: null as Row | null,
    authUpdates: [] as { id: string; attrs: Row }[],
    authCreates: [] as Row[],
    emails: [] as { to: string; html: string }[],
    emailFails: false,
  },
}));

vi.mock('@/lib/supabase/auth-helpers', () => ({
  verifyApiAuth: async () => ({ customer: { id: 'admin-1', email: 'admin@firstelevencleaners.com', role: 'admin' }, user: {} }),
}));
vi.mock('@/lib/error-reporting', () => ({ reportError: vi.fn() }));
vi.mock('@/lib/resend', async (original) => ({
  ...(await original<typeof import('@/lib/resend')>()),
  sendEmail: async (mail: { to: string; html: string }) => {
    state.emails.push(mail);
    return { success: !state.emailFails };
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    const b: Record<string, unknown> = {
      select: () => b,
      eq: () => b,
      insert: () => b,
      update: () => b,
      maybeSingle: async () => ({ data: state.existingCustomer, error: null }),
      single: async () => ({ data: { id: 'cust-1', created_at: '2026-10-05T00:00:00Z' }, error: null }),
      then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
    };
    return {
      from: () => b,
      auth: {
        admin: {
          updateUserById: async (id: string, attrs: Row) => {
            state.authUpdates.push({ id, attrs });
            return { data: { user: { id } }, error: null };
          },
          createUser: async (attrs: Row) => {
            state.authCreates.push(attrs);
            return { data: { user: { id: 'new-auth-id' } }, error: null };
          },
          generateLink: async () => ({ data: { properties: { hashed_token: 'tok123' } }, error: null }),
          listUsers: async () => ({ data: { users: [] }, error: null }),
        },
      },
    };
  },
}));

import { POST } from '@/app/api/staff/route';

function addStaff(role = 'driver') {
  return POST(
    new Request('http://localhost/api/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Driver Person',
        email: 'driver.person@example.com',
        phone: '2145550100',
        role,
        password: 'AdminChosen#2026',
      }),
    })
  );
}

describe('Adding staff never overwrites or returns passwords (SEC-22)', () => {
  beforeEach(() => {
    state.existingCustomer = null;
    state.authUpdates = [];
    state.authCreates = [];
    state.emails = [];
    state.emailFails = false;
  });

  it('elevates an existing account without touching its password', async () => {
    state.existingCustomer = { id: 'cust-1', auth_id: 'auth-existing', email: 'driver.person@example.com', full_name: 'Driver Person', role: 'customer' };
    const res = await addStaff();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(state.authUpdates).toHaveLength(1);
    expect(state.authUpdates[0].attrs).not.toHaveProperty('password');
    expect(JSON.stringify(body)).not.toContain('AdminChosen#2026');
    expect(body.message).toContain('existing password is unchanged');
  });

  it('creates a new account with the admin-chosen password but never echoes it', async () => {
    const res = await addStaff();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(state.authCreates[0]).toMatchObject({ password: 'AdminChosen#2026' });
    expect(body).not.toHaveProperty('temporary_password');
    expect(JSON.stringify(body)).not.toContain('AdminChosen#2026');
  });

  it('emails a set-password link, never the password', async () => {
    const body = await (await addStaff()).json();
    expect(body.email_sent).toBe(true);
    expect(state.emails[0].to).toBe('driver.person@example.com');
    expect(state.emails[0].html).toContain('token_hash=tok123&amp;type=recovery');
    expect(state.emails[0].html).not.toContain('AdminChosen#2026');
  });

  // Phase 2: a sales manager's welcome email points at the Sales Command Center
  it('adds a sales manager and links them to the Sales Command Center', async () => {
    const res = await addStaff('sales_manager');
    expect(res.status).toBe(200);
    expect(state.authCreates[0]).toMatchObject({ user_metadata: expect.objectContaining({ role: 'sales_manager' }) });
    expect(state.emails[0].html).toContain('Sales Manager');
  });

  it('still adds the staff member when the email fails, and says so', async () => {
    state.emailFails = true;
    const res = await addStaff();
    expect(res.status).toBe(200);
    expect((await res.json()).email_sent).toBe(false);
  });
});
