import type { createAdminClient } from '@/lib/supabase/admin';

/**
 * The $15 card per rep (client 2026-12-18): how many new customers used a rep's code for $15
 * off their first order, how many of those orders were delivered and paid, and how many named
 * the customer who shared the card ("Who gave you this card?") and how many of those earned
 * their $15. Shown in Mission Control beside the van report. Server only.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

export const CARD_REPORT_DAYS = [7, 30, 90, 0] as const; // 0: since the start

export interface CardReportRow {
  code: string;
  repName: string;
  kind: 'field' | 'driver';
  /** First orders booked with the $15 off (not cancelled) */
  used: number;
  /** Of those, delivered and paid */
  paid: number;
  /** Of those, fully refunded */
  refunded: number;
  /** The $15s given on those orders */
  discount: number;
  /** Bookings that named the customer who shared the card */
  sharers: number;
  /** Sharers whose $15 landed (not taken back) */
  sharersPaid: number;
  /** Sharer credits voided or taken back after a refund or lost chargeback */
  sharersVoid: number;
}

export interface CardReport {
  days: number;
  rows: CardReportRow[];
  totals: Omit<CardReportRow, 'code' | 'repName' | 'kind'>;
}

interface RepRow {
  code: string;
  rep_name: string;
  kind: string | null;
}
interface OrderRow {
  rep_code: string | null;
  status: string | null;
  payment_status: string | null;
  intro_discount: number | string | null;
}
interface ReferralRow {
  code: string;
  status: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function buildCardReport(input: { reps: RepRow[]; orders: OrderRow[]; referrals: ReferralRow[] }, days: number): CardReport {
  const empty = (): Omit<CardReportRow, 'code' | 'repName' | 'kind'> => ({ used: 0, paid: 0, refunded: 0, discount: 0, sharers: 0, sharersPaid: 0, sharersVoid: 0 });
  const byCode = new Map<string, CardReportRow>(
    input.reps.map((r) => [r.code, { code: r.code, repName: r.rep_name, kind: r.kind === 'driver' ? 'driver' : 'field', ...empty() }])
  );
  for (const o of input.orders) {
    const row = o.rep_code ? byCode.get(o.rep_code) : undefined;
    if (!row || o.status === 'cancelled' || !(Number(o.intro_discount) > 0)) continue;
    row.used += 1;
    row.discount += Number(o.intro_discount);
    if (o.status === 'delivered' && o.payment_status === 'charged') row.paid += 1;
    if (o.payment_status === 'refunded') row.refunded += 1;
  }
  for (const r of input.referrals) {
    const row = byCode.get(r.code);
    if (!row) continue;
    row.sharers += 1;
    if (r.status === 'rewarded') row.sharersPaid += 1;
    if (r.status === 'void') row.sharersVoid += 1;
  }
  const rows = [...byCode.values()]
    .filter((r) => r.used || r.sharers)
    .map((r) => ({ ...r, discount: round2(r.discount) }))
    .sort((a, b) => b.used - a.used || a.code.localeCompare(b.code));
  const totals = empty();
  for (const r of rows) for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += r[k];
  totals.discount = round2(totals.discount);
  return { days, rows, totals };
}

/** The last `days` days of bookings (0: since the start). */
export async function loadCardReport(supabase: AdminClient, days: number, now: Date = new Date()): Promise<CardReport> {
  const since = days > 0 ? new Date(now.getTime() - days * 86_400_000).toISOString() : null;
  let ordersQuery = supabase.from('orders').select('rep_code, status, payment_status, intro_discount').gt('intro_discount', 0);
  let referralsQuery = supabase.from('referrals').select('code, status').eq('source', 'card');
  if (since) {
    ordersQuery = ordersQuery.gte('created_at', since);
    referralsQuery = referralsQuery.gte('created_at', since);
  }
  const [{ data: reps, error: repsError }, { data: orders, error: ordersError }, { data: referrals, error: referralsError }] = await Promise.all([
    supabase.from('reps').select('code, rep_name, kind').order('code'),
    ordersQuery.limit(20000),
    referralsQuery.limit(20000),
  ]);
  const error = repsError || ordersError || referralsError;
  if (error) throw error;
  return buildCardReport({ reps: reps || [], orders: orders || [], referrals: referrals || [] }, days);
}
