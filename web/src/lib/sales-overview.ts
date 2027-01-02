import type { createAdminClient } from '@/lib/supabase/admin';
import { allRows } from '@/lib/supabase/all-rows';
import { customerJourneys } from '@/lib/order-two-report';
import { STARTING_XI, droppedOff, payoutWeekOf, startingXi, type Conversion } from '@/lib/rep-payouts';
import { openFollowUps } from '@/lib/sales-contact';
import { STARTER_BAG_ID, onHand, stockFlag } from '@/lib/sales-materials';
import { PROSPECT_STAGES } from '@/lib/sales-prospects';
import { loadFieldSales, loadLostDisputes, loadReps, rowsFor, teamWeek } from '@/lib/sales-report';
import { getSalesSwitch } from '@/lib/sales-switch';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';

/**
 * The Overview and Pipeline screens (docs/phase-2/screens.md). Server only, reads only, counts
 * from lib/sales-report.ts so every screen agrees.
 */
type Admin = ReturnType<typeof createAdminClient>;

export const MISSION_TARGET = 1000;
export const OVERVIEW_PERIODS = ['today', 'week', 'month'] as const;
export type OverviewPeriod = (typeof OVERVIEW_PERIODS)[number];

/** First and last day (Dallas) of the period that today falls in. */
export function periodDays(period: OverviewPeriod, today: string): { from: string; to: string } {
  if (period === 'today') return { from: today, to: today };
  if (period === 'week') {
    const from = payoutWeekOf(`${today}T18:00:00Z`);
    return { from, to: addDaysToDate(from, 6) };
  }
  const from = `${today.slice(0, 7)}-01`;
  const next = addDaysToDate(from, 31);
  return { from, to: addDaysToDate(`${next.slice(0, 7)}-01`, -1) };
}

/**
 * Mission 1,000: customers with an order delivered and paid, from any source, each counted once.
 * An order refunded in full, or whose chargeback was lost, doesn't count.
 */
export async function missionCount(supabase: Admin): Promise<number> {
  const [orders, lost] = await Promise.all([
    allRows<{ id: string; customer_id: string }>((from, to) =>
      supabase.from('orders').select('id, customer_id').eq('status', 'delivered').eq('payment_status', 'charged').order('id').range(from, to)
    ),
    loadLostDisputes(supabase),
  ]);
  return new Set(orders.filter((o) => !lost.has(o.id)).map((o) => o.customer_id)).size;
}

/** Prospects at each stage, merged and erased ones left out (as in the lists they open). */
async function stageCounts(supabase: Admin, tests: boolean) {
  const all = await allRows<{ stage: string; is_test: boolean }>((from, to) => supabase.from('prospects').select('id, stage, is_test').is('merged_at', null).is('erased_at', null).order('id').range(from, to));
  const counted = all.filter((p) => tests || !p.is_test);
  return { stages: PROSPECT_STAGES.map((s) => ({ key: s.key, label: s.label, count: counted.filter((p) => p.stage === s.key).length })), leftOut: all.length - counted.length };
}

/**
 * Each territory's Starting XI: how many of its first 11 verified first orders on a field code
 * are in (the payout report's own numbering). A territory shows once it has an active field code
 * or a first order; the fullest first.
 */
export function territoryProgress(
  conversions: readonly Conversion[],
  territories: readonly { id: string; name: string }[],
  activeFieldTerritories: ReadonlySet<string>
): { id: string; name: string; count: number; target: number }[] {
  const counts = new Map<string, number>();
  const numbered = startingXi(conversions);
  for (const c of conversions) if (numbered.has(c.id) && c.territory_id) counts.set(c.territory_id, (counts.get(c.territory_id) ?? 0) + 1);
  return territories
    .filter((t) => counts.has(t.id) || activeFieldTerritories.has(t.id))
    .map((t) => ({ id: t.id, name: t.name, count: counts.get(t.id) ?? 0, target: STARTING_XI }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

export async function loadOverview(supabase: Admin, period: OverviewPeriod, now: Date = new Date()) {
  const today = texasDate(now);
  const tomorrow = addDaysToDate(today, 1);
  const { from, to } = periodDays(period, today);
  const start = texasDayStartUtc(from);
  const end = texasDayStartUtc(addDaysToDate(to, 1));
  const settings = await getSalesSwitch(supabase);
  const tests = settings.mode !== 'on'; // field-test records count during the field test only

  let doors = supabase.from('sales_visits').select('id', { count: 'exact', head: true }).gte('recorded_at', start).lt('recorded_at', end);
  let prospects = supabase.from('prospects').select('id', { count: 'exact', head: true }).is('merged_at', null).gte('created_at', start).lt('created_at', end);
  if (!tests) {
    doors = doors.eq('is_test', false);
    prospects = prospects.eq('is_test', false);
  }
  const [mission, week, doorCount, prospectCount, paid, overdue, duplicates, items, stock, plans, reps, { stages }, everyConversion, territories, fieldCodes] = await Promise.all([
    missionCount(supabase),
    teamWeek(supabase, payoutWeekOf(now)),
    doors,
    prospects,
    // The payout report's rule for a verified first order (field codes, as they are now), over the chosen days
    allRows<Pick<Conversion, 'rep_code' | 'captured_at' | 'refunded_at' | 'charged_back_at'>>((a, b) =>
      supabase.from('rep_conversions').select('id, rep_code, captured_at, refunded_at, charged_back_at').gte('captured_at', start).lt('captured_at', end).order('id').range(a, b)
    ),
    openFollowUps(supabase, { until: texasDayStartUtc(today), close: false }),
    supabase.from('prospects').select('id', { count: 'exact', head: true }).is('merged_at', null).not('duplicate_of', 'is', null),
    supabase.from('sales_materials').select('id, name').eq('active', true),
    allRows<{ associate_id: string; material_id: string; given: number; handed_out: number; returned: number }>((a, b) =>
      supabase.from('material_stock').select('associate_id, material_id, given, handed_out, returned').order('associate_id').order('material_id').range(a, b)
    ),
    allRows<{ associate_id: string }>((a, b) => supabase.from('sales_assignments').select('id, associate_id').eq('assignment_date', tomorrow).order('id').range(a, b)),
    loadReps(supabase),
    stageCounts(supabase, tests),
    // Starting XI counts from the very first conversion, as the payout report does
    allRows<Conversion>((a, b) =>
      supabase.from('rep_conversions').select('id, customer_id, order_id, rep_code, rep_kind, territory_id, captured_at, refunded_at, charged_back_at').order('id').range(a, b)
    ),
    supabase.from('territories').select('id, name').order('id'),
    supabase.from('reps').select('territory_id, kind, active').limit(5000),
  ]);
  for (const r of [doorCount, prospectCount, duplicates, items, territories, fieldCodes]) if (r.error) throw r.error;

  const nameOf = new Map(week.lines.map((l) => [l.person, l.name]));
  const itemName = new Map((items.data ?? []).map((m) => [m.id, m.name]));
  const driverCodes = new Set(reps.filter((r) => r.kind === 'driver').map((r) => r.code));
  // Someone never given a starter bag has no stock row at all: that's none on hand
  const team = [...week.team];
  const noBag = itemName.has(STARTER_BAG_ID) ? team.filter((id) => !stock.some((s) => s.associate_id === id && s.material_id === STARTER_BAG_ID)) : [];
  const held = [...stock.filter((s) => week.team.has(s.associate_id) && itemName.has(s.material_id)), ...noBag.map((id) => ({ associate_id: id, material_id: STARTER_BAG_ID, given: 0, handed_out: 0, returned: 0 }))];
  const planned = new Set(plans.map((p) => p.associate_id));
  const inPeriod = (iso: string) => Date.parse(iso) >= Date.parse(start) && Date.parse(iso) < Date.parse(end);
  return {
    period,
    from,
    to,
    today,
    tomorrow,
    mission: { count: mission, target: MISSION_TARGET },
    totals: {
      doors: doorCount.count ?? 0,
      prospects: prospectCount.count ?? 0,
      bookings: week.sales.filter((s) => inPeriod(s.booked_at)).length,
      paid: paid.filter((c) => !driverCodes.has(c.rep_code) && !droppedOff(c)).length,
      overdue: overdue.rows.length,
    },
    associates: week.lines.filter((l) => week.team.has(l.person) || l.doors + l.prospects + l.bookings + l.paid > 0).map(({ person, name, doors: d, prospects: p, bookings, paid: pd, cardPaid }) => ({ person, name, doors: d, prospects: p, bookings, paid: pd - cardPaid })),
    stages,
    territories: territoryProgress(
      everyConversion,
      territories.data ?? [],
      new Set((fieldCodes.data ?? []).filter((r) => r.kind !== 'driver' && r.active !== false && r.territory_id).map((r) => r.territory_id as string))
    ),
    needs: {
      duplicates: duplicates.count ?? 0,
      overdue: overdue.rows.length,
      stock: held
        .map((s) => ({ name: nameOf.get(s.associate_id) ?? 'Staff member', item: itemName.get(s.material_id)!, on_hand: onHand(s), flag: stockFlag(onHand(s)) }))
        .filter((s) => s.flag)
        .sort((a, b) => a.on_hand - b.on_hand || a.name.localeCompare(b.name)),
      unplanned: team.filter((id) => !planned.has(id)).map((id) => nameOf.get(id) ?? 'Staff member').sort((a, b) => a.localeCompare(b)),
    },
  };
}

/** Prospects by stage, then what the customers won in the field did next. */
export async function loadPipeline(supabase: Admin, now: Date = new Date()) {
  const settings = await getSalesSwitch(supabase);
  const tests = settings.mode !== 'on';
  const [{ stages, leftOut }, reps] = await Promise.all([stageCounts(supabase, tests), loadReps(supabase)]);
  const { sales: all, orders } = await loadFieldSales(supabase, reps);
  const live = all.filter((s) => s.status !== 'cancelled');
  const sales = live.filter((s) => tests || !s.is_test);
  const won = new Map(sales.map((s) => [s.customer_id, Date.parse(s.booked_at)]));
  // The Growth tab's rule (a second pickup, not cancelled, within 21 days), counted from the field sale
  const journeys = customerJourneys(
    orders.filter((o) => Date.parse(o.created_at) >= (won.get(o.customer_id) ?? Infinity) && o.status !== 'cancelled').map((o) => ({ customer_id: o.customer_id, pickup_date: o.pickup_date, zip: null })),
    texasDate(now)
  );
  const members = await rowsFor<{ customer_id: string }>(won.keys(), (part, from, to) =>
    supabase.from('routine_memberships').select('id, customer_id').in('customer_id', part).neq('status', 'cancelled').order('id').range(from, to)
  );
  const second = [...journeys.values()];
  return {
    stages,
    testsShown: tests,
    testLeftOut: leftOut + live.length - sales.length,
    next: {
      won: sales.length,
      fromProspect: sales.filter((s) => s.prospect_id).length,
      paid: sales.filter((s) => s.status === 'paid' || s.status === 'delivered_paid').length,
      second: second.filter((j) => j.reached).length,
      stillOpen: second.filter((j) => j.open).length,
      routine: new Set(members.map((m) => m.customer_id)).size,
    },
  };
}
