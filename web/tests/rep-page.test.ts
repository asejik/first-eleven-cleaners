import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Client 2026-12-01: a field rep sees only their own codes, sign-ups and payout, with
// customers by first name only. A driver's intake view carries no customer list.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
let linked: Row[] = [];
const filters: Array<[string, string, unknown]> = [];
const fake = {
  from: (table: string) => {
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => (filters.push([table, c, v]), b),
      in: (c: string, v: unknown) => (filters.push([table, c, v]), b),
      order: () => b,
      limit: () => b,
      then: (resolve: (r: unknown) => unknown) =>
        Promise.resolve({
          error: null,
          data:
            table === 'reps'
              ? linked
              : table === 'customers'
                ? [{ id: 'c1', full_name: 'Ada Lovelace', email: 'ada@example.com', rep_code: '1D-W1-JM', rep_code_at: '2026-12-01T12:00:00Z' }]
                : [],
        }).then(resolve),
    };
    return b;
  },
};
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => fake }));
vi.mock('@/lib/supabase/auth-helpers', () => ({ verifyApiAuth: async () => ({ customer: { id: 'rep-1', role: 'rep' }, user: {} }) }));
vi.mock('@/lib/rep-payouts', () => ({
  payoutWeekOf: () => '2026-11-30',
  lastClosedWeek: () => '2026-11-23',
  droppedOff: () => false,
  buildPayoutReport: async (_s: unknown, week: string) => ({
    week,
    weekEnd: week,
    rows: [
      { code: '1D-W1-JM', signups: 1, verified: 1, cardConversions: 0, startingXi: [], amount: 10 },
      { code: '2D-W1-XX', signups: 9, verified: 9, cardConversions: 0, startingXi: [], amount: 90 },
    ],
  }),
}));

import { GET } from '@/app/api/rep/route';

const call = async () => (await GET(new Request('http://localhost/api/rep'))).json();

beforeEach(() => {
  filters.length = 0;
  linked = [{ code: '1D-W1-JM', kind: 'field', active: true }];
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abc.supabase.co';
});

describe('rep page', () => {
  it('returns only the codes linked to this login, and no customer contact details', async () => {
    const body = await call();
    expect(filters).toContainEqual(['reps', 'login_customer_id', 'rep-1']);
    expect(filters).toContainEqual(['customers', 'rep_code', ['1D-W1-JM']]);
    expect(body.weeks[0].total).toBe(10);
    expect(JSON.stringify(body)).not.toMatch(/2D-W1-XX|Lovelace|ada@example\.com/);
    expect(body.signups[0].first_name).toBe('Ada');
  });

  it('returns nothing when no code is linked', async () => {
    linked = [];
    expect(await call()).toEqual({ codes: [], signups: [], weeks: [] });
  });
});
