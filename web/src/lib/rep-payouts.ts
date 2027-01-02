import { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';
import { addDaysToDate, dayOfWeek, texasDate, texasDayStartUtc } from '@/lib/texas-time';
import { reportError } from '@/lib/error-reporting';
import { territoryForZip } from '@/lib/founding';
import { allRows } from '@/lib/supabase/all-rows';
import { csvCell } from '@/lib/csv';

/**
 * The weekly payout report (client 2026-10-14). "Verified" means captured, not booked: a
 * customer's first order on a rep code is recorded when the card is actually charged
 * (rep_conversions, one per customer). Field reps get $10 for every verified first order plus
 * $25 for each of the first 11 in the territory (Starting XI); drivers, whose codes are on the
 * referral cards they leave in bags and lobbies, get $5 per conversion and no Starting XI. "If
 * the order is fully refunded in the same payout week, it drops off." The week is Monday to
 * Sunday (Dallas); the report is ready Monday morning. Once a week has closed nothing can drop
 * off it, so a paid week never changes. A lost chargeback (client 2026-12-18) drops off in its
 * own week the same way; lost in a later week, the commission is taken back. A payout never
 * goes below $0 (client 2026-12-19): what can't be taken back that week carries over and comes
 * off the rep's next commissions, shown as its own "Chargeback adjustment" line. Nothing is
 * stored: every week is worked out again from the conversions at the current rates, so a closed
 * week keeps its figures unless the rates are changed. A rep switched off with money still owed,
 * or whose chargeback is lost after they were switched off, is flagged to the owner.
 * Chargebacks follow the person, not the code (client 2026-12-20): the codes linked to one login
 * (`reps.login_customer_id`) are one person, so what one code owes comes off that code's
 * commissions first, then off the person's other codes, from the week the codes were linked
 * (`login_linked_at`), so linking never changes a week already paid. Once none of their codes is
 * active, the owner can write off what they still owe now (`rep_write_offs`, always in the
 * current week, so no paid week changes): it stops showing as "to recover" and stays in the
 * history and the CSV as "Written off".
 * A first order refunded in full in a later week than it was paid (client 2027-01-03) takes back
 * the per-order commission ($10; a driver's $5) the same way, from the payout week of
 * `REFUND_TAKE_BACK_FROM` on, so no week already paid changes. A Starting XI bonus is kept.
 * Server only.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

export const STARTING_XI = 11;
export type RepKind = 'field' | 'driver';

export interface RepRates {
  fieldPerOrder: number;
  startingXiBonus: number;
  driverPerOrder: number;
}
export const DEFAULT_REP_RATES: RepRates = { fieldPerOrder: 10, startingXiBonus: 25, driverPerOrder: 5 };

const RATES_KEY = 'rep_rates';

export async function getRepRates(supabase: AdminClient): Promise<RepRates> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', RATES_KEY).maybeSingle();
  // Never commission worked out at the wrong rates because a read failed
  if (error) throw error;
  const saved = (data?.value ?? {}) as Partial<Record<keyof RepRates, unknown>>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
  return {
    fieldPerOrder: num(saved.fieldPerOrder, DEFAULT_REP_RATES.fieldPerOrder),
    startingXiBonus: num(saved.startingXiBonus, DEFAULT_REP_RATES.startingXiBonus),
    driverPerOrder: num(saved.driverPerOrder, DEFAULT_REP_RATES.driverPerOrder),
  };
}

export async function saveRepRates(supabase: AdminClient, rates: RepRates, by: string): Promise<void> {
  const { error } = await supabase
    .from('app_settings')
    .upsert({ key: RATES_KEY, value: rates as unknown as Json, updated_at: new Date().toISOString(), updated_by: by });
  if (error) throw error;
}

/** The Monday (Dallas date) of the payout week a moment falls in. */
export function payoutWeekOf(when: Date | string): string {
  const date = texasDate(typeof when === 'string' ? new Date(when) : when);
  const dow = dayOfWeek(date); // 0 = Sunday
  return addDaysToDate(date, -((dow + 6) % 7));
}

/** The week the report opens on: the one just ended (on a Monday morning, last week). */
export function lastClosedWeek(now: Date = new Date()): string {
  return addDaysToDate(payoutWeekOf(now), -7);
}

type One<T> = T | T[] | null | undefined;
const firstOf = <T,>(v: One<T>): T | null => (Array.isArray(v) ? v[0] : v) ?? null;

/**
 * The card was charged: if this is the customer's first order and they carry a rep code,
 * record the verified first order (once per customer). Never stops the charge it follows.
 */
export async function recordRepConversion(supabase: AdminClient, orderId: string, now: Date = new Date()): Promise<void> {
  try {
    const { data: order } = await supabase
      .from('orders')
      .select('id, customer_id, rep_code, created_at, address:addresses(zip), customer:customers!customer_id(rep_code)')
      .eq('id', orderId)
      .maybeSingle();
    if (!order?.customer_id) return;
    // The code stamped on the customer (the first one they used), else the one on this order
    const code = firstOf(order.customer as One<{ rep_code: string | null }>)?.rep_code || order.rep_code;
    if (!code) return;
    // Their first order: nothing earlier that wasn't cancelled
    const { data: earlier } = await supabase
      .from('orders')
      .select('id')
      .eq('customer_id', order.customer_id)
      .neq('status', 'cancelled')
      .lt('created_at', order.created_at)
      .limit(1);
    if (earlier && earlier.length > 0) return;
    const { data: rep } = await supabase.from('reps').select('code, kind, territory_id').eq('code', code).maybeSingle();
    if (!rep) return;
    const zip = firstOf(order.address as One<{ zip: string | null }>)?.zip;
    const territory = (zip ? await territoryForZip(supabase, zip) : null)?.id ?? rep.territory_id;
    await supabase
      .from('rep_conversions')
      .upsert(
        { customer_id: order.customer_id, order_id: order.id, rep_code: rep.code, rep_kind: rep.kind === 'driver' ? 'driver' : 'field', territory_id: territory, captured_at: now.toISOString() },
        { onConflict: 'customer_id', ignoreDuplicates: true }
      );
  } catch (err) {
    reportError('rep-payouts', err, { details: `Order ${orderId}: verified first order not recorded for the payout report` });
  }
}

/**
 * The order was fully refunded: note when, so the report can drop it in its own week, or take
 * the commission back in a later one. A failed note is reported: without it nothing is taken back.
 */
export async function markRepConversionRefunded(supabase: AdminClient, orderId: string, now: Date = new Date()): Promise<void> {
  try {
    const { error } = await supabase.from('rep_conversions').update({ refunded_at: now.toISOString() }).eq('order_id', orderId).is('refunded_at', null);
    if (error) throw error;
  } catch (err) {
    reportError('rep-payouts', err, { details: `Order ${orderId}: refund not noted for the payout report` });
  }
}

/**
 * The chargeback on the order was lost: note when, so the report can take the commission back.
 * If the rep's code is already switched off, nothing can be recovered: flag it to the owner.
 */
export async function markRepConversionChargedBack(supabase: AdminClient, orderId: string, now: Date = new Date()): Promise<void> {
  let noted: { rep_code: string }[] | null = null;
  try {
    const { data, error } = await supabase
      .from('rep_conversions')
      .update({ charged_back_at: now.toISOString() })
      .eq('order_id', orderId)
      .is('charged_back_at', null)
      .select('rep_code');
    if (error) throw error;
    noted = data;
  } catch (err) {
    reportError('rep-payouts', err, { alert: true, details: `Order ${orderId}: lost chargeback not noted for the payout report` });
    return;
  }
  const code = noted?.[0]?.rep_code;
  if (!code) return;
  try {
    // Another active code of the same person keeps recovering it: nothing to flag
    if ((await personOf(supabase, code)).anyActive) return;
    const owed = await chargebackOwed(supabase, code, now);
    if (owed > 0) {
      reportError(`rep-payouts/left/${code}`, `A chargeback was lost on ${code}, which is switched off: $${owed.toFixed(2)} of refunds and chargebacks can't be recovered from their commissions. Write it off, or switch the code back on to keep recovering it.`, { alert: true });
    }
  } catch (err) {
    reportError('rep-payouts', err, { alert: true, details: `Order ${orderId}: could not check whether ${code} is switched off with chargebacks owed` });
  }
}

export interface Conversion {
  id: string;
  customer_id: string;
  order_id: string;
  rep_code: string;
  rep_kind: string;
  territory_id: string | null;
  captured_at: string;
  refunded_at: string | null;
  charged_back_at?: string | null;
}

/** Fully refunded, or its chargeback lost, in the same payout week it was verified: it drops off. */
export function droppedOff(c: Pick<Conversion, 'captured_at' | 'refunded_at' | 'charged_back_at'>): boolean {
  const week = payoutWeekOf(c.captured_at);
  return (Boolean(c.refunded_at) && payoutWeekOf(c.refunded_at!) === week) || (Boolean(c.charged_back_at) && payoutWeekOf(c.charged_back_at!) === week);
}

/** Its chargeback was lost in a later week than it was paid: the commission comes off then. */
export function chargedBackLater(c: Pick<Conversion, 'captured_at' | 'refunded_at' | 'charged_back_at'>): boolean {
  return Boolean(c.charged_back_at) && !droppedOff(c);
}

/** The first payout week (its Monday) in which a later full refund takes the commission back. */
export const REFUND_TAKE_BACK_FROM = '2027-01-04';

/**
 * Refunded in full in a later week than it was paid: the per-order commission comes off then.
 * Not for a refund made before this rule began, nor one made after its chargeback was already
 * lost (the chargeback took the whole commission).
 */
export function refundedLater(c: Pick<Conversion, 'captured_at' | 'refunded_at' | 'charged_back_at'>): boolean {
  if (!c.refunded_at || droppedOff(c)) return false;
  const week = payoutWeekOf(c.refunded_at);
  if (week < REFUND_TAKE_BACK_FROM) return false;
  return !c.charged_back_at || payoutWeekOf(c.charged_back_at) >= week;
}

/** Starting XI: the first 11 field-rep conversions per territory that didn't drop off, numbered 1-11. */
export function startingXi(conversions: readonly Conversion[]): Map<string, number> {
  const numbers = new Map<string, number>();
  const counts = new Map<string, number>();
  const ordered = [...conversions]
    .filter((c) => c.rep_kind === 'field' && c.territory_id && !droppedOff(c))
    .sort((a, b) => Date.parse(a.captured_at) - Date.parse(b.captured_at) || a.id.localeCompare(b.id));
  for (const c of ordered) {
    const n = (counts.get(c.territory_id!) || 0) + 1;
    if (n > STARTING_XI) continue;
    counts.set(c.territory_id!, n);
    numbers.set(c.id, n);
  }
  return numbers;
}

export interface PayoutRow {
  code: string;
  repName: string;
  kind: RepKind;
  territoryId: string;
  signups: number;
  verified: number;
  startingXi: number[];
  cardConversions: number;
  /** Paid in an earlier week, chargeback lost this week: how many, and the commission they cost. */
  chargebacks: number;
  deduction: number;
  /** Paid in an earlier week, refunded in full this week: how many, and the commission taken back. */
  refunds: number;
  refundDeduction: number;
  /** This week's commission before any chargeback or refund comes off */
  earned: number;
  /** Chargebacks still to recover from earlier weeks */
  owedBefore: number;
  /** The adjustment for chargebacks and later refunds: taken off this week's commission (never more than it) */
  adjustment: number;
  /** Still to recover after this week, carried to the next */
  owedAfter: number;
  /** earned - adjustment: never below $0 */
  amount: number;
  /** false once this rep code is switched off */
  active: boolean;
  /** The same person's other codes (one login): chargebacks come off either */
  otherCodes: string[];
  /** Of this week's adjustment, what was owed on the person's other codes */
  forOtherCodes: number;
  /** false once every code of the person is switched off (left): what's still owed is the owner's to write off */
  personActive: boolean;
  /** Written off by the owner at the end of this week (no longer to recover) */
  writtenOff: number;
}

export interface PayoutReport {
  week: string;
  weekEnd: string;
  rates: RepRates;
  rows: PayoutRow[];
  total: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** What a later full refund takes back: the per-order (or per-conversion) commission, never the Starting XI bonus. */
const perOrder = (c: Conversion, rates: RepRates) => (c.rep_kind === 'driver' ? rates.driverPerOrder : rates.fieldPerOrder);

/** What one conversion paid: per order (or per conversion), plus its Starting XI bonus. */
function commissionFor(c: Conversion, xi: Map<string, number>, rates: RepRates): number {
  return c.rep_kind === 'driver' ? rates.driverPerOrder : rates.fieldPerOrder + (xi.has(c.id) ? rates.startingXiBonus : 0);
}

const emptyWeek = (): WeekFigures => ({ earned: 0, deduction: 0, refundDeduction: 0, verified: [], lost: [], refunded: [] });

interface WeekFigures {
  earned: number;
  /** Everything taken back this week: lost chargebacks and later refunds */
  deduction: number;
  /** The part of `deduction` that is later refunds */
  refundDeduction: number;
  verified: Conversion[];
  lost: Conversion[];
  refunded: Conversion[];
}

/**
 * Every payout week up to and including `week` in which a rep earned or lost commission,
 * per rep code: the figures the carry-over runs through, oldest first.
 */
function weeksByRep(all: readonly Conversion[], xi: Map<string, number>, rates: RepRates, week: string): Map<string, Map<string, WeekFigures>> {
  const byRep = new Map<string, Map<string, WeekFigures>>();
  const at = (code: string, w: string): WeekFigures => {
    const weeks = byRep.get(code) ?? new Map<string, WeekFigures>();
    byRep.set(code, weeks);
    const f = weeks.get(w) ?? emptyWeek();
    weeks.set(w, f);
    return f;
  };
  for (const c of all) {
    if (droppedOff(c)) continue;
    const paid = payoutWeekOf(c.captured_at);
    if (paid <= week) {
      const f = at(c.rep_code, paid);
      f.earned += commissionFor(c, xi, rates);
      f.verified.push(c);
    }
    const refunded = refundedLater(c);
    if (refunded) {
      const refundWeek = payoutWeekOf(c.refunded_at!);
      if (refundWeek <= week) {
        const f = at(c.rep_code, refundWeek);
        f.deduction += perOrder(c, rates);
        f.refundDeduction += perOrder(c, rates);
        f.refunded.push(c);
      }
    }
    if (chargedBackLater(c)) {
      const lostWeek = payoutWeekOf(c.charged_back_at!);
      if (lostWeek <= week) {
        const f = at(c.rep_code, lostWeek);
        // What an earlier refund already took back isn't taken twice
        f.deduction += commissionFor(c, xi, rates) - (refunded ? perOrder(c, rates) : 0);
        f.lost.push(c);
      }
    }
  }
  return byRep;
}


interface CodeWeek {
  f: WeekFigures;
  owedBefore: number;
  adjustment: number;
  forOtherCodes: number;
  owedAfter: number;
  amount: number;
  writtenOff: number;
}

/**
 * Runs the carry-over through one person's weeks (all their codes, oldest first) and returns each
 * code's figures for `week`. Each week, what a code owes (carried in, plus chargebacks lost that
 * week) comes off its own commission first, then off the person's other codes, in code order, for
 * codes linked by then (`sharesFrom`: the payout week each code's login was linked; null: never).
 * A payout never goes below $0; what's left carries over, less anything written off that week.
 */
function carryOverPerson(
  codes: readonly string[],
  byRep: Map<string, Map<string, WeekFigures>>,
  writeOffs: Map<string, Map<string, number>>,
  week: string,
  sharesFrom: Map<string, string | null> = new Map()
): Map<string, CodeWeek> {
  const owed = new Map(codes.map((c) => [c, 0]));
  const weeks = new Set<string>([week]);
  for (const c of codes) {
    for (const w of byRep.get(c)?.keys() ?? []) weeks.add(w);
    for (const w of writeOffs.get(c)?.keys() ?? []) weeks.add(w);
  }
  const result = new Map<string, CodeWeek>();
  for (const w of [...weeks].filter((x) => x <= week).sort()) {
    const fig = (c: string) => byRep.get(c)?.get(w) ?? emptyWeek();
    const before = new Map(owed);
    const due = new Map(codes.map((c) => [c, round2(owed.get(c)! + fig(c).deduction)]));
    const left = new Map(codes.map((c) => [c, fig(c).earned]));
    const adjustment = new Map(codes.map((c) => [c, 0]));
    const forOthers = new Map(codes.map((c) => [c, 0]));
    const take = (from: string, owedOn: string) => {
      const t = round2(Math.min(left.get(from)!, due.get(owedOn)!));
      if (t <= 0) return;
      left.set(from, round2(left.get(from)! - t));
      adjustment.set(from, round2(adjustment.get(from)! + t));
      due.set(owedOn, round2(due.get(owedOn)! - t));
      if (from !== owedOn) forOthers.set(from, round2(forOthers.get(from)! + t));
    };
    for (const c of codes) take(c, c);
    const sharing = (c: string) => {
      const from = sharesFrom.get(c);
      return Boolean(from && from <= w);
    };
    for (const c of codes) for (const other of codes) if (other !== c && sharing(c) && sharing(other)) take(other, c);
    for (const c of codes) {
      const writtenOff = round2(Math.min(due.get(c)!, writeOffs.get(c)?.get(w) ?? 0));
      owed.set(c, round2(due.get(c)! - writtenOff));
      if (w === week) {
        const f = fig(c);
        result.set(c, {
          f,
          owedBefore: before.get(c)!,
          adjustment: adjustment.get(c)!,
          forOtherCodes: forOthers.get(c)!,
          owedAfter: owed.get(c)!,
          amount: round2(f.earned - adjustment.get(c)!),
          writtenOff,
        });
      }
    }
  }
  return result;
}

/** Who a code belongs to: one login's codes are one person; a code with no login is its own. */
const personKey = (r: { code: string; login_customer_id?: string | null }) => (r.login_customer_id ? `p:${r.login_customer_id}` : `c:${r.code}`);

/** The person holding a code: all their codes, and whether any is still active. */
export async function personOf(supabase: AdminClient, code: string): Promise<{ codes: string[]; anyActive: boolean }> {
  const { data: rep } = await supabase.from('reps').select('code, active, login_customer_id').eq('code', code).maybeSingle();
  if (!rep) return { codes: [code], anyActive: false };
  if (!rep.login_customer_id) return { codes: [rep.code], anyActive: rep.active !== false };
  const { data: all } = await supabase.from('reps').select('code, active').eq('login_customer_id', rep.login_customer_id);
  const list = all && all.length ? all : [rep];
  return { codes: list.map((r) => r.code), anyActive: list.some((r) => r.active !== false) };
}

/** One payout week (its Monday), per rep code. */
export async function buildPayoutReport(supabase: AdminClient, week: string): Promise<PayoutReport> {
  const weekEnd = addDaysToDate(week, 6);
  const from = texasDayStartUtc(week);
  const to = texasDayStartUtc(addDaysToDate(week, 7));
  const [rates, { data: reps, error: repsError }, conversions, { data: signups, error: signupsError }, { data: writeOffRows, error: writeOffsError }] = await Promise.all([
    getRepRates(supabase),
    supabase.from('reps').select('code, rep_name, kind, territory_id, active, login_customer_id, login_linked_at').order('code'),
    // Every conversion up to the end of the week: Starting XI and the carry-over count from the very first
    allRows<Conversion>((a, b) =>
      supabase.from('rep_conversions').select('id, customer_id, order_id, rep_code, rep_kind, territory_id, captured_at, refunded_at, charged_back_at').lt('captured_at', to).order('id').range(a, b)
    ),
    supabase.from('customers').select('rep_code, rep_code_at').gte('rep_code_at', from).lt('rep_code_at', to).limit(20000),
    supabase.from('rep_write_offs').select('rep_code, week, amount').lte('week', week).limit(20000),
  ]);
  // A failed read is an error, never a report of $0
  const failed = repsError || signupsError || writeOffsError;
  if (failed) throw failed;
  const all = conversions;
  const xi = startingXi(all);
  const byRep = weeksByRep(all, xi, rates, week);
  const writeOffs = new Map<string, Map<string, number>>();
  for (const w of writeOffRows || []) {
    const weeks = writeOffs.get(w.rep_code) ?? new Map<string, number>();
    weeks.set(w.week, round2((weeks.get(w.week) ?? 0) + Number(w.amount)));
    writeOffs.set(w.rep_code, weeks);
  }

  // One carry-over per person, across their codes (reps come ordered by code)
  const people = new Map<string, NonNullable<typeof reps>>();
  for (const r of reps || []) people.set(personKey(r), [...(people.get(personKey(r)) ?? []), r]);
  const figures = new Map<string, CodeWeek>();
  const personFor = new Map<string, { codes: string[]; active: boolean }>();
  for (const list of people.values()) {
    const codes = list.map((r) => r.code);
    const person = { codes, active: list.some((r) => r.active !== false) };
    const sharesFrom = new Map(list.map((r) => [r.code, r.login_customer_id && r.login_linked_at ? payoutWeekOf(r.login_linked_at) : null]));
    for (const [code, cw] of carryOverPerson(codes, byRep, writeOffs, week, sharesFrom)) figures.set(code, cw);
    for (const code of codes) personFor.set(code, person);
  }

  const rows: PayoutRow[] = (reps || []).map((r) => {
    const kind: RepKind = r.kind === 'driver' ? 'driver' : 'field';
    const { f, owedBefore, adjustment, forOtherCodes, owedAfter, amount, writtenOff } = figures.get(r.code)!;
    const person = personFor.get(r.code)!;
    const numbers = f.verified.map((c) => xi.get(c.id)).filter((n): n is number => n !== undefined).sort((a, b) => a - b);
    return {
      code: r.code,
      repName: r.rep_name,
      kind,
      territoryId: r.territory_id,
      signups: (signups || []).filter((s) => s.rep_code === r.code).length,
      verified: kind === 'field' ? f.verified.length : 0,
      startingXi: numbers,
      cardConversions: kind === 'driver' ? f.verified.length : 0,
      chargebacks: f.lost.length,
      deduction: round2(f.deduction - f.refundDeduction),
      refunds: f.refunded.length,
      refundDeduction: round2(f.refundDeduction),
      earned: round2(f.earned),
      owedBefore,
      adjustment,
      owedAfter,
      amount,
      active: r.active !== false,
      otherCodes: person.codes.filter((c) => c !== r.code),
      forOtherCodes,
      personActive: person.active,
      writtenOff,
    };
  });
  const shown = rows.filter((r) => r.signups || r.verified || r.cardConversions || r.chargebacks || r.refunds || r.owedBefore || r.owedAfter || r.writtenOff || r.adjustment);
  return { week, weekEnd, rates, rows: shown, total: round2(shown.reduce((sum, r) => sum + r.amount, 0)) };
}

/** What the person holding a code (all their codes) still owes in chargebacks after the current week. */
export async function chargebackOwed(supabase: AdminClient, code: string, now: Date = new Date()): Promise<number> {
  const [report, person] = await Promise.all([buildPayoutReport(supabase, payoutWeekOf(now)), personOf(supabase, code)]);
  return round2(report.rows.filter((r) => person.codes.includes(r.code)).reduce((sum, r) => sum + r.owedAfter, 0));
}

export type WriteOffResult = { ok: true; amount: number; week: string } | { ok: false; reason: 'still_active' | 'nothing_owed' | 'already' };

/**
 * The owner writes off what a code still owes now (client 2026-12-20): recorded in the current
 * payout week, which isn't paid yet, so no paid week changes. Only once none of the person's codes
 * is active (otherwise their next commissions recover it), and once per code per week. The amount
 * is worked out here, never taken from the browser.
 */
export async function writeOffChargebacks(
  supabase: AdminClient,
  code: string,
  by: string | null,
  note: string | null,
  now: Date = new Date()
): Promise<WriteOffResult> {
  const week = payoutWeekOf(now);
  if ((await personOf(supabase, code)).anyActive) return { ok: false, reason: 'still_active' };
  const row = (await buildPayoutReport(supabase, week)).rows.find((r) => r.code === code);
  const amount = row?.owedAfter ?? 0;
  if (amount <= 0) return { ok: false, reason: 'nothing_owed' };
  const { error } = await supabase.from('rep_write_offs').insert({ rep_code: code, week, amount, note, written_off_by: by });
  if (error) {
    if ((error as { code?: string }).code === '23505') return { ok: false, reason: 'already' };
    throw error;
  }
  return { ok: true, amount, week };
}

/** The report as a spreadsheet (CSV). */
export function payoutReportCsv(report: PayoutReport): string {
  const head = [
    'Week', 'Rep code', 'Rep', 'Type', 'Signups', 'Verified first orders', 'Starting XI', 'Referral-card conversions',
    'Chargebacks', 'Chargebacks lost ($)', 'Earned ($)', 'Adjustment ($)', 'Written off ($)', 'Still to recover ($)', 'Payout ($)',
    'Same person as', 'Refunds taken back', 'Refunds taken back ($)',
  ];
  const lines = report.rows.map((r) =>
    [
      `${report.week} to ${report.weekEnd}`,
      r.code,
      r.repName,
      r.kind === 'driver' ? 'Driver' : 'Field rep',
      r.signups,
      r.verified,
      r.startingXi.length ? r.startingXi.map((n) => `#${n}`).join(' ') : 0,
      r.cardConversions,
      r.chargebacks,
      r.deduction.toFixed(2),
      r.earned.toFixed(2),
      r.adjustment.toFixed(2),
      r.writtenOff.toFixed(2),
      r.owedAfter.toFixed(2),
      r.amount.toFixed(2),
      r.otherCodes.join(' '),
      r.refunds,
      r.refundDeduction.toFixed(2),
    ]
      .map(csvCell)
      .join(',')
  );
  lines.push(['', '', '', '', '', '', '', '', '', '', '', '', '', 'Total', report.total.toFixed(2), '', '', ''].map(csvCell).join(','));
  return [head.join(','), ...lines].join('\n') + '\n';
}
