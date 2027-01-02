import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { buildPayoutReport, droppedOff, lastClosedWeek, payoutWeekOf } from '@/lib/rep-payouts';
import { greetingFirstName } from '@/lib/sanitize';
import { apiError } from '@/lib/api-errors';

/**
 * A rep's own page (client 2026-12-01): "only their own code, sign-ups and payout". Codes are
 * the ones the owner linked to this login; nothing else is ever returned, and customers appear
 * by first name only.
 */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin', 'rep', 'driver'], request);
    if (auth.errorResponse) return auth.errorResponse;
    if (!isSupabaseConfigured() || !auth.customer) return NextResponse.json({ codes: [], signups: [], weeks: [] });
    const supabase = createAdminClient();
    const { data: reps, error } = await supabase.from('reps').select('code, kind, active').eq('login_customer_id', auth.customer.id).order('code');
    if (error) throw error;
    const codes = (reps || []).map((r) => r.code);
    if (codes.length === 0) return NextResponse.json({ codes: [], signups: [], weeks: [] });

    const thisWeek = payoutWeekOf(new Date());
    const [{ data: customers }, { data: conversions }, ...reports] = await Promise.all([
      supabase.from('customers').select('id, full_name, rep_code, rep_code_at').in('rep_code', codes).order('rep_code_at', { ascending: false }).limit(500),
      supabase.from('rep_conversions').select('customer_id, captured_at, refunded_at, charged_back_at').in('rep_code', codes).limit(5000),
      buildPayoutReport(supabase, thisWeek),
      buildPayoutReport(supabase, lastClosedWeek()),
    ]);
    const verified = new Set((conversions || []).filter((c) => !droppedOff(c)).map((c) => c.customer_id));

    return NextResponse.json({
      codes: reps,
      signups: (customers || []).map((c) => ({
        first_name: greetingFirstName(c.full_name, 'Customer'),
        code: c.rep_code,
        signed_up_at: c.rep_code_at,
        verified: verified.has(c.id),
      })),
      weeks: reports.map((report) => {
        const rows = report.rows.filter((r) => codes.includes(r.code));
        return {
          week: report.week,
          weekEnd: report.weekEnd,
          rows: rows.map((r) => ({ code: r.code, signups: r.signups, verified: r.verified + r.cardConversions, startingXi: r.startingXi, chargebacks: r.chargebacks, deduction: r.deduction, refunds: r.refunds, refundDeduction: r.refundDeduction, earned: r.earned, adjustment: r.adjustment, owedAfter: r.owedAfter, amount: r.amount })),
          total: Math.round(rows.reduce((sum, r) => sum + r.amount, 0) * 100) / 100,
        };
      }),
    });
  } catch (err: unknown) {
    return apiError('api/rep', err, 500);
  }
}
