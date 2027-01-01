import { describe, expect, it, vi } from 'vitest';
import { ProspectSchema, PROSPECT_INTERESTS, interestLabel, joinInterests, splitInterests } from '@/lib/sales-prospects';
import { activeStaffOnly, isDeactivatedLogin } from '@/lib/staff-active';
import { VISIT_EXPORT_MAX_DAYS, areasOfVisit, visitExportFilters, visitsCsvText } from '@/lib/sales-visits-export';

vi.mock('@/lib/error-reporting', () => ({ reportError: vi.fn() }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = { client_id: uuid(1), full_name: 'Maria Lopez', phone: '2145550101', consent: { phone: false, email: false } };

describe('Interested in: Wash & Fold, and more than one (client 2027-01-01)', () => {
  it('offers Wash & Fold', () => {
    expect(PROSPECT_INTERESTS.map((i) => i.label)).toContain('Wash & Fold');
  });
  it('keeps several as one value, in the list order, without repeats or unknown keys', () => {
    expect(joinInterests(['routine', 'wash_fold', 'dry_cleaning', 'wash_fold'])).toBe('dry_cleaning,wash_fold,routine');
    expect(joinInterests(['nonsense'])).toBeNull();
    expect(joinInterests([])).toBeNull();
    expect(joinInterests(null)).toBeNull();
    expect(splitInterests('dry_cleaning, household')).toEqual(['dry_cleaning', 'household']);
  });
  it('every choice ticked fits the column (120 characters)', () => {
    expect(joinInterests(PROSPECT_INTERESTS.map((i) => i.key))!.length).toBeLessThanOrEqual(120);
  });
  it('labels one or several, and nothing for none', () => {
    expect(interestLabel('household')).toBe('Household items (bedding, drapes)');
    expect(interestLabel('dry_cleaning,wash_fold')).toBe('Dry cleaning, Wash & Fold');
    expect(interestLabel(null)).toBe('');
  });
  it('the form takes a list, and still takes the single choice a phone saved before the change', () => {
    const list = ProspectSchema.safeParse({ ...base, interest: ['wash_fold', 'alterations'] });
    expect(list.success && list.data.interest).toBe('wash_fold,alterations');
    const single = ProspectSchema.safeParse({ ...base, interest: 'household' });
    expect(single.success && single.data.interest).toBe('household');
    const none = ProspectSchema.safeParse(base);
    expect(none.success && none.data.interest).toBeNull();
    expect(ProspectSchema.safeParse({ ...base, interest: ['leather'] }).success).toBe(false);
  });
});

describe('Deactivated staff are left out of the lists where someone is chosen', () => {
  const now = new Date('2027-01-02T12:00:00Z');
  it('banned or marked not active means deactivated', () => {
    expect(isDeactivatedLogin({ banned_until: '2099-01-01T00:00:00Z' }, now)).toBe(true);
    expect(isDeactivatedLogin({ banned_until: '2026-01-01T00:00:00Z' }, now)).toBe(false);
    expect(isDeactivatedLogin({ user_metadata: { is_active: false } }, now)).toBe(true);
    expect(isDeactivatedLogin({ user_metadata: {} }, now)).toBe(false);
  });
  const rows = [
    { id: 'ada', auth_id: 'a1' },
    { id: 'bo', auth_id: 'a2' },
    { id: 'kab', auth_id: 'a3' },
    { id: 'nologin', auth_id: null },
  ];
  const logins: Record<string, object> = { a1: { banned_until: '2099-01-01T00:00:00Z' }, a2: { user_metadata: { is_active: false } }, a3: { user_metadata: { is_active: true } } };
  const client = (getUserById: unknown) => ({ auth: { admin: { getUserById } } }) as never;
  it('keeps active staff and people without a login, asking only about the people listed', async () => {
    const getUserById = vi.fn(async (id: string) => ({ data: { user: { id, ...logins[id] } }, error: null }));
    expect((await activeStaffOnly(client(getUserById), rows)).map((r) => r.id)).toEqual(['kab', 'nologin']);
    expect(getUserById).toHaveBeenCalledTimes(3);
  });
  it('lists everyone if the logins can’t be read', async () => {
    expect(await activeStaffOnly(client(vi.fn().mockResolvedValue({ data: { user: null }, error: new Error('down') })), rows)).toHaveLength(4);
    expect(await activeStaffOnly(client(undefined), rows)).toHaveLength(4);
  });
});

describe('Visits export', () => {
  const p = (q: string) => new URLSearchParams(q);
  it('defaults to today, swaps days given backwards, and ignores anything that isn’t a day or an id', () => {
    expect(visitExportFilters(p(''), '2027-01-05')).toEqual({ from: '2027-01-05', to: '2027-01-05', associate: '', area: '' });
    expect(visitExportFilters(p('from=2027-01-09&to=2027-01-05'), '2027-01-10')).toMatchObject({ from: '2027-01-05', to: '2027-01-09' });
    expect(visitExportFilters(p(`from=nope&associate=x&area=${uuid(7)}`), '2027-01-05')).toEqual({ from: '2027-01-05', to: '2027-01-05', associate: '', area: uuid(7) });
  });
  it('never covers more than about three months', () => {
    const f = visitExportFilters(p('from=2026-01-01&to=2027-01-01'), '2027-01-05');
    const days = (Date.parse(f.to) - Date.parse(f.from)) / 86_400_000 + 1;
    expect(days).toBe(VISIT_EXPORT_MAX_DAYS);
  });
  const areas = [
    { territory_id: '1A', name: 'Carrollton South', zips: ['75006'] },
    { territory_id: '1A', name: 'Addison', zips: ['75001', '75006'] },
    { territory_id: '1D', name: 'Plano West', zips: ['75006'] },
  ];
  it('a visit’s area comes from its ZIP, inside its own territory', () => {
    expect(areasOfVisit({ zip: '75006', territory_id: '1A' }, areas)).toBe('Addison / Carrollton South');
    expect(areasOfVisit({ zip: '75001', territory_id: '1A' }, areas)).toBe('Addison');
    expect(areasOfVisit({ zip: null, territory_id: '1A' }, areas)).toBe('');
    expect(areasOfVisit({ zip: '75999', territory_id: '1A' }, areas)).toBe('');
  });
  it('writes one line per visit in Dallas time, with formulas kept as text', () => {
    const csv = visitsCsvText(
      [{ associate_id: 'ada', street: '1234 Elm St', unit: null, zip: '75001', territory_id: '1A', outcome: 'not_home', notes: '=HYPERLINK("x")', is_test: true, recorded_at: '2027-01-05T21:30:00Z' }],
      new Map([['ada', 'Ada Obi']]),
      areas
    );
    const [header, line] = csv.replace('\uFEFF', '').trim().split('\r\n');
    expect(header).toBe('Date,Time,Associate,Street,Unit,ZIP,Territory,Area,Outcome,Notes,Field test');
    expect(line).toBe(`2027-01-05,3:30 PM,Ada Obi,1234 Elm St,,75001,1A,Addison,Not home,"'=HYPERLINK(""x"")",Yes`);
    expect(csv.startsWith('\uFEFF')).toBe(true);
  });
});
