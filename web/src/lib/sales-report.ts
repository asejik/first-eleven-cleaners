import type { createAdminClient } from '@/lib/supabase/admin';
import { allRows } from '@/lib/supabase/all-rows';
import { buildPayoutReport } from '@/lib/rep-payouts';
import { getSalesSwitch, salesOpenFor } from '@/lib/sales-switch';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';

/**
 * The figures behind the manager's reports and the associate's rank (docs/phase-2/data-model.md
 * "Reports", AT-15). One place, so every screen agrees. Server only, reads only.
 *
 * - A field sale is a customer won by an associate: the booking made from a prospect's link, or
 *   a customer's first order when the code that earns the commission (the customer's first code,
 *   else the order's, as in rep-payouts.ts) is a field associate's, and was there by then: a
 *   regular customer who types a code later wasn't won by it. One per customer. A prospect who
 *   cancels the linked booking and books again is still that prospect's sale.
 * - Prospects count for whoever holds them now (a manager can pass them on, or merge two).
 * - Paid orders and commission are never worked out here: they come from buildPayoutReport().
 * - A person's codes (one login) are one line.
 * - Test records count during the field test only.
 * No order totals or payment details are read: managers don't see them (access.md).
 */
type Admin = ReturnType<typeof createAdminClient>;

const CHUNK = 100;
/** Requests at the same time, so a long list doesn't flood the database. */
const PARALLEL = 5;

/** Every row for a list of ids: 100 ids at a time, each read in full however many rows it has. */
export async function rowsFor<T>(ids: Iterable<string>, page: (part: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const list = [...new Set(ids)];
  const parts = Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, i * CHUNK + CHUNK));
  const out: T[] = [];
  for (let i = 0; i < parts.length; i += PARALLEL) {
    for (const rows of await Promise.all(parts.slice(i, i + PARALLEL).map((part) => allRows<T>((from, to) => page(part, from, to))))) out.push(...rows);
  }
  return out;
}

export interface Rep {
  code: string;
  rep_name: string;
  kind: string | null;
  login_customer_id: string | null;
}
export async function loadReps(supabase: Admin): Promise<Rep[]> {
  return allRows<Rep>((from, to) => supabase.from('reps').select('code, rep_name, kind, login_customer_id').order('code').range(from, to));
}

/** Who a code belongs to: the login it's linked to, or the code itself when it has none. */
export const personOfCode = (rep: Pick<Rep, 'code' | 'login_customer_id'>) => rep.login_customer_id ?? `code:${rep.code}`;

export type SaleStatus = 'booked' | 'paid' | 'delivered' | 'delivered_paid' | 'refunded' | 'charged_back' | 'cancelled';

export interface SaleOrder {
  id: string;
  customer_id: string;
  status: string;
  payment_status: string;
  rep_code: string | null;
  prospect_id: string | null;
  pickup_date: string;
  created_at: string;
}
export interface FieldSale {
  order_id: string;
  customer_id: string;
  prospect_id: string | null;
  /** The code that earns the commission, when there is one */
  code: string | null;
  /** The associate: a customers.id, or `code:XX` for a code with no login; null when nobody is left to credit */
  person: string | null;
  booked_at: string;
  pickup_date: string;
  status: SaleStatus;
  /** Booked by a prospect registered in the field test */
  is_test: boolean;
}

export function saleStatus(order: Pick<SaleOrder, 'status' | 'payment_status'>, lost: { refunded: boolean; chargedBack: boolean }): SaleStatus {
  if (lost.chargedBack) return 'charged_back';
  if (lost.refunded || order.payment_status === 'refunded') return 'refunded';
  if (order.status === 'cancelled') return 'cancelled';
  const paid = order.payment_status === 'charged';
  if (order.status === 'delivered') return paid ? 'delivered_paid' : 'delivered';
  return paid ? 'paid' : 'booked';
}

export interface SalesInput {
  reps: readonly Rep[];
  orders: readonly SaleOrder[];
  /** Customer id to the first code they used, and when */
  customerCodes: ReadonlyMap<string, { rep_code: string | null; rep_code_at: string | null }>;
  /** Prospect id to the associate who holds it, and whether it's a field-test record */
  prospects: ReadonlyMap<string, { owner_id: string | null; is_test: boolean }>;
  /** Order id to its commission record */
  conversions: ReadonlyMap<string, { rep_code: string; refunded_at: string | null; charged_back_at: string | null }>;
  /** Orders whose card dispute the business lost (also without a commission) */
  lostDisputes: ReadonlySet<string>;
}

/** The sale that won each customer (a cancelled booking only counts as one when it's all there is). */
export function buildFieldSales({ reps, orders, customerCodes, prospects, conversions, lostDisputes }: SalesInput): FieldSale[] {
  const byCode = new Map(reps.map((r) => [r.code, r]));
  const byCustomer = new Map<string, SaleOrder[]>();
  for (const o of orders) byCustomer.set(o.customer_id, [...(byCustomer.get(o.customer_id) ?? []), o]);
  const sales: FieldSale[] = [];
  for (const [customerId, list] of byCustomer) {
    list.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
    const live = list.filter((o) => o.status !== 'cancelled');
    const pool = live.length ? live : list;
    const order = pool.find((o) => o.prospect_id) ?? pool[0];
    const conversion = conversions.get(order.id);
    const own = customerCodes.get(customerId);
    const ownCode = own?.rep_code && (order.rep_code || (own.rep_code_at && Date.parse(own.rep_code_at) <= Date.parse(order.created_at))) ? own.rep_code : null;
    const code = conversion?.rep_code ?? ownCode ?? order.rep_code;
    const rep = code ? byCode.get(code) : undefined;
    const field = rep && rep.kind !== 'driver' ? rep : undefined;
    const prospectId = order.prospect_id ?? list.find((o) => o.prospect_id)?.prospect_id ?? null;
    if (!field && !prospectId) continue;
    const prospect = prospectId ? prospects.get(prospectId) : undefined;
    sales.push({
      order_id: order.id,
      customer_id: customerId,
      prospect_id: prospectId,
      code: field?.code ?? null,
      person: field ? personOfCode(field) : prospect?.owner_id ?? null,
      booked_at: order.created_at,
      pickup_date: order.pickup_date,
      status: saleStatus(order, { refunded: Boolean(conversion?.refunded_at), chargedBack: Boolean(conversion?.charged_back_at) || lostDisputes.has(order.id) }),
      is_test: Boolean(prospect?.is_test),
    });
  }
  return sales.sort((a, b) => Date.parse(b.booked_at) - Date.parse(a.booked_at) || a.order_id.localeCompare(b.order_id));
}

/** Orders whose card dispute was lost or accepted: the payments webhook writes each state as an event. */
export async function loadLostDisputes(supabase: Admin): Promise<Set<string>> {
  const events = await allRows<{ order_id: string; note: string | null }>((from, to) =>
    supabase.from('order_events').select('id, order_id, note').eq('triggered_by', 'Square Dispute Gateway').order('id').range(from, to)
  );
  return new Set(events.filter((e) => /\((LOST|ACCEPTED)\)/.test(e.note ?? '')).map((e) => e.order_id));
}

const ORDER_COLUMNS = 'id, customer_id, status, payment_status, rep_code, prospect_id, pickup_date, created_at' as const;

/** Every field sale so far, the newest booking first, with all the orders of the customers won. */
export async function loadFieldSales(supabase: Admin, reps: readonly Rep[]): Promise<{ sales: FieldSale[]; orders: SaleOrder[] }> {
  const fieldCodes = reps.filter((r) => r.kind !== 'driver').map((r) => r.code);
  const [linked, coded, signups] = await Promise.all([
    allRows<{ customer_id: string }>((from, to) => supabase.from('orders').select('id, customer_id').not('prospect_id', 'is', null).order('id').range(from, to)),
    rowsFor<{ customer_id: string }>(fieldCodes, (part, from, to) => supabase.from('orders').select('id, customer_id').in('rep_code', part).order('id').range(from, to)),
    rowsFor<{ id: string }>(fieldCodes, (part, from, to) => supabase.from('customers').select('id').in('rep_code', part).order('id').range(from, to)),
  ]);
  const customerIds = new Set([...linked.map((o) => o.customer_id), ...coded.map((o) => o.customer_id), ...signups.map((c) => c.id)]);
  const [customers, orders, conversions, lostDisputes] = await Promise.all([
    rowsFor<{ id: string; rep_code: string | null; rep_code_at: string | null }>(customerIds, (part, from, to) => supabase.from('customers').select('id, rep_code, rep_code_at').in('id', part).order('id').range(from, to)),
    rowsFor<SaleOrder>(customerIds, (part, from, to) => supabase.from('orders').select(ORDER_COLUMNS).in('customer_id', part).order('id').range(from, to)),
    rowsFor<{ order_id: string; rep_code: string; refunded_at: string | null; charged_back_at: string | null }>(customerIds, (part, from, to) =>
      supabase.from('rep_conversions').select('order_id, rep_code, refunded_at, charged_back_at').in('customer_id', part).order('id').range(from, to)
    ),
    loadLostDisputes(supabase),
  ]);
  const prospectIds = orders.map((o) => o.prospect_id).filter((id): id is string => Boolean(id));
  const prospects = await rowsFor<{ id: string; owner_id: string | null; is_test: boolean }>(prospectIds, (part, from, to) => supabase.from('prospects').select('id, owner_id, is_test').in('id', part).order('id').range(from, to));
  const sales = buildFieldSales({
    reps,
    orders,
    customerCodes: new Map(customers.map((c) => [c.id, c])),
    prospects: new Map(prospects.map((p) => [p.id, p])),
    conversions: new Map(conversions.map((c) => [c.order_id, c])),
    lostDisputes,
  });
  return { sales, orders };
}

/** Names for people keys: staff by id (someone who has left still shows), a code with no login by its rep's name. */
export async function personNames(supabase: Admin, people: Iterable<string>, reps: readonly Rep[]): Promise<Map<string, string>> {
  const names = new Map(reps.map((r) => [`code:${r.code}`, `${r.rep_name} (no login)`]));
  const ids = [...new Set(people)].filter((p) => !p.startsWith('code:'));
  for (const c of await rowsFor<{ id: string; full_name: string | null }>(ids, (part, from, to) => supabase.from('customers').select('id, full_name').in('id', part).order('id').range(from, to))) {
    names.set(c.id, c.full_name || 'Staff member');
  }
  return names;
}

export interface TeamLine {
  person: string;
  name: string;
  codes: string[];
  doors: number;
  prospects: number;
  /** Of the prospects registered in the week (not counting existing customers), how many have booked since */
  prospectsBooked: number;
  prospectsOpen: number;
  bookings: number;
  /** From the payout report: first orders whose card was charged this week */
  paid: number;
  /** Of those, driver referral cards: only for someone who holds both kinds of code */
  cardPaid: number;
  /** From the payout report: this week's payout, after any chargeback adjustment */
  commission: number;
  adjustment: number;
  owedAfter: number;
}

/**
 * One payout week (Monday to Sunday, Dallas), a line per associate. Everyone whose login the
 * sales tools are open to is listed, and anyone else with something that week.
 */
export async function teamWeek(supabase: Admin, week: string): Promise<{ lines: TeamLine[]; testLeftOut: number; team: Set<string>; sales: FieldSale[] }> {
  const from = texasDayStartUtc(week);
  const to = texasDayStartUtc(addDaysToDate(week, 7));
  const [settings, reps, payout, staff, visits, prospects] = await Promise.all([
    getSalesSwitch(supabase),
    loadReps(supabase),
    buildPayoutReport(supabase, week),
    allRows<{ id: string; role: string | null }>((a, b) => supabase.from('customers').select('id, role').eq('role', 'rep').order('id').range(a, b)),
    allRows<{ associate_id: string; is_test: boolean }>((a, b) =>
      supabase.from('sales_visits').select('id, associate_id, is_test').gte('recorded_at', from).lt('recorded_at', to).order('id').range(a, b)
    ),
    allRows<{ id: string; owner_id: string | null; stage: string; is_test: boolean }>((a, b) =>
      supabase.from('prospects').select('id, owner_id, stage, is_test').is('merged_at', null).gte('created_at', from).lt('created_at', to).order('id').range(a, b)
    ),
  ]);
  const { sales } = await loadFieldSales(supabase, reps);
  const counts = (r: { is_test: boolean }) => settings.mode !== 'on' || !r.is_test;
  const live = sales.filter((s) => s.status !== 'cancelled' && counts(s));
  const bookedProspects = new Set(live.map((s) => s.prospect_id).filter(Boolean));

  const team = new Set(staff.filter((s) => salesOpenFor(settings, s)).map((s) => s.id));
  const byCode = new Map(reps.map((r) => [r.code, r]));
  const lines = new Map<string, TeamLine>();
  const line = (person: string) => {
    let l = lines.get(person);
    if (!l) {
      l = {
        person, name: '', codes: reps.filter((r) => personOfCode(r) === person).map((r) => r.code),
        doors: 0, prospects: 0, prospectsBooked: 0, prospectsOpen: 0, bookings: 0, paid: 0, cardPaid: 0, commission: 0, adjustment: 0, owedAfter: 0,
      };
      lines.set(person, l);
    }
    return l;
  };
  for (const id of team) line(id);
  for (const v of visits) if (counts(v)) line(v.associate_id).doors += 1;
  for (const p of prospects) {
    if (!counts(p) || !p.owner_id) continue;
    const l = line(p.owner_id);
    l.prospects += 1;
    // Registered as someone who was a customer already: nothing to win
    if (p.stage === 'customer' && !bookedProspects.has(p.id)) continue;
    l.prospectsOpen += 1;
    if (bookedProspects.has(p.id)) l.prospectsBooked += 1;
  }
  for (const s of live) if (s.person && Date.parse(s.booked_at) >= Date.parse(from) && Date.parse(s.booked_at) < Date.parse(to)) line(s.person).bookings += 1;
  // People who only hold driver cards aren't associates: their pay stays on the payout report
  const associates = new Set(reps.filter((r) => r.kind !== 'driver').map(personOfCode));
  for (const row of payout.rows) {
    const rep = byCode.get(row.code);
    if (!rep) continue;
    const person = personOfCode(rep);
    if (!associates.has(person) && !team.has(person)) continue;
    const l = line(person);
    l.paid += row.verified + row.cardConversions;
    l.cardPaid += row.cardConversions;
    l.commission += row.amount;
    l.adjustment += row.adjustment;
    l.owedAfter += row.owedAfter;
  }
  const names = await personNames(supabase, lines.keys(), reps);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const out = [...lines.values()].map((l) => ({ ...l, name: names.get(l.person) ?? 'Staff member', commission: round2(l.commission), adjustment: round2(l.adjustment), owedAfter: round2(l.owedAfter) }));
  out.sort((a, b) => byResults(a, b) || a.name.localeCompare(b.name));
  return { lines: out, testLeftOut: visits.filter((v) => !counts(v)).length + prospects.filter((p) => !counts(p)).length, team, sales: live };
}

/** Paid orders won in the field first (not driver cards), then bookings, prospects and doors. */
export const byResults = (a: TeamLine, b: TeamLine) => b.paid - b.cardPaid - (a.paid - a.cardPaid) || b.bookings - a.bookings || b.prospects - a.prospects || b.doors - a.doors;

/**
 * One associate's place in the team, equal results sharing a place. Null when they aren't in
 * the team, or have nothing yet this week. Only their own figures: no name, count or pay of
 * anyone else (access.md "Leaderboard").
 */
export function rankOf(lines: readonly TeamLine[], team: ReadonlySet<string>, me: string) {
  const members = lines.filter((l) => team.has(l.person));
  const mine = members.find((l) => l.person === me);
  if (!mine) return null;
  const started = mine.paid - mine.cardPaid + mine.bookings + mine.prospects + mine.doors > 0;
  return {
    rank: started ? members.filter((l) => byResults(l, mine) < 0).length + 1 : null,
    of: members.length,
    doors: mine.doors,
    prospects: mine.prospects,
    bookings: mine.bookings,
    paid: mine.paid - mine.cardPaid,
  };
}

/** An associate's planned days, the newest first, with the doors recorded each day. */
export async function assignmentHistory(supabase: Admin, associateId: string, today: string = texasDate(), limit = 30) {
  const plans = await supabase
    .from('sales_assignments')
    .select('id, assignment_date, territory_id, neighbourhood_id, target_doors, target_prospects, target_bookings')
    .eq('associate_id', associateId)
    .lte('assignment_date', today)
    .order('assignment_date', { ascending: false })
    .limit(limit);
  if (plans.error) throw plans.error;
  const rows = plans.data ?? [];
  if (rows.length === 0) return [];
  const [settings, territories, neighbourhoods, visits] = await Promise.all([
    getSalesSwitch(supabase),
    supabase.from('territories').select('id, name'),
    rowsFor<{ id: string; name: string }>(rows.map((r) => r.neighbourhood_id).filter((id): id is string => Boolean(id)), (part, a, b) =>
      supabase.from('neighbourhoods').select('id, name').in('id', part).order('id').range(a, b)
    ),
    allRows<{ recorded_at: string; is_test: boolean }>((a, b) =>
      supabase
        .from('sales_visits')
        .select('id, recorded_at, is_test')
        .eq('associate_id', associateId)
        .gte('recorded_at', texasDayStartUtc(rows[rows.length - 1].assignment_date))
        .lt('recorded_at', texasDayStartUtc(addDaysToDate(today, 1)))
        .order('id')
        .range(a, b)
    ),
  ]);
  if (territories.error) throw territories.error;
  const territoryName = new Map((territories.data ?? []).map((t) => [t.id, t.name]));
  const areaName = new Map(neighbourhoods.map((n) => [n.id, n.name]));
  const doors = new Map<string, number>();
  for (const v of visits) {
    if (settings.mode === 'on' && v.is_test) continue;
    const day = texasDate(v.recorded_at);
    doors.set(day, (doors.get(day) ?? 0) + 1);
  }
  return rows.map((r) => ({
    id: r.id,
    date: r.assignment_date,
    territory: territoryName.get(r.territory_id) ?? r.territory_id,
    neighbourhood: r.neighbourhood_id ? areaName.get(r.neighbourhood_id) ?? null : null,
    target_doors: r.target_doors,
    target_prospects: r.target_prospects,
    target_bookings: r.target_bookings,
    doors: doors.get(r.assignment_date) ?? 0,
  }));
}
