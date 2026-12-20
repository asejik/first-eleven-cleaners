import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { buildPayoutReport, getRepRates, lastClosedWeek, payoutReportCsv, payoutWeekOf, saveRepRates, writeOffChargebacks, DEFAULT_REP_RATES } from '@/lib/rep-payouts';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';
import type { Json } from '@/types/database';

/**
 * The weekly payout report (client 2026-10-14). GET ?week=YYYY-MM-DD (any day in the week;
 * default: the week just ended) returns it per rep code, or as a CSV file with &format=csv.
 * POST saves the rates, or with { action: 'write_off', code } writes off what a rep who has left
 * still owes now, in the current week (client 2026-12-20; the amount is worked out on the
 * server). Each row carries `owedNow`, what is still owed in the current week, for the button.
 * Admin only, audit-logged.
 */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

const WriteOffSchema = z.object({
  action: z.literal('write_off'),
  code: z.string().min(1).max(40),
  note: z.string().trim().max(300).optional(),
});

const WRITE_OFF_REFUSED: Record<string, { status: number; error: string }> = {
  still_active: { status: 409, error: 'This rep still has an active code, so their next commissions recover it.' },
  nothing_owed: { status: 409, error: 'Nothing is still to recover for that week.' },
  already: { status: 409, error: 'Already written off this week for this code. Anything lost since comes up next week.' },
};

const RatesSchema = z.object({
  fieldPerOrder: z.number().min(0).max(1000),
  startingXiBonus: z.number().min(0).max(1000),
  driverPerOrder: z.number().min(0).max(1000),
});

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const params = new URL(request.url).searchParams;
    const asked = params.get('week') || '';
    const week = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? payoutWeekOf(`${asked}T18:00:00Z`) : lastClosedWeek();
    if (!isSupabaseConfigured()) {
      return NextResponse.json({ week, weekEnd: week, rates: DEFAULT_REP_RATES, rows: [], total: 0 });
    }
    const supabase = createAdminClient();
    const report = await buildPayoutReport(supabase, week);
    if (params.get('format') === 'csv') {
      return new NextResponse(payoutReportCsv(report), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="rep-payouts-${report.week}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    // What each code still owes now (the current week): a write-off is always made there
    const current = payoutWeekOf(new Date());
    const now = current === report.week ? report : await buildPayoutReport(supabase, current);
    const owedNow = new Map(now.rows.map((r) => [r.code, r.owedAfter]));
    return NextResponse.json({ ...report, rows: report.rows.map((r) => ({ ...r, owedNow: owedNow.get(r.code) ?? 0 })) });
  } catch (err: unknown) {
    return apiError('api/mission-control/rep-payouts', err, 500);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json().catch(() => null);
    if (body && typeof body === 'object' && (body as { action?: unknown }).action === 'write_off') {
      const asked = WriteOffSchema.safeParse(body);
      if (!asked.success) return NextResponse.json({ error: 'Choose a rep code.' }, { status: 400 });
      if (!isSupabaseConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
      const supabase = createAdminClient();
      const result = await writeOffChargebacks(supabase, asked.data.code, auth.customer?.id ?? null, asked.data.note || null);
      if (!result.ok) return NextResponse.json({ error: WRITE_OFF_REFUSED[result.reason].error }, { status: WRITE_OFF_REFUSED[result.reason].status });
      await recordAdminAction(supabase, {
        actor: auth.customer,
        action: 'rep.chargebacks_written_off',
        targetType: 'rep',
        targetId: asked.data.code,
        details: { week: result.week, amount: result.amount, note: asked.data.note || null },
        ip: getClientIp(request),
      });
      return NextResponse.json({ success: true, amount: result.amount });
    }
    const parsed = RatesSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: 'Rates are dollar amounts from 0 to 1000.' }, { status: 400 });
    if (!isSupabaseConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const before = await getRepRates(supabase);
    await saveRepRates(supabase, parsed.data, auth.customer?.email || 'admin');
    await recordAdminAction(supabase, {
      actor: auth.customer,
      action: 'rep.rates',
      targetType: 'settings',
      targetId: 'rep_rates',
      details: { before: before as unknown as Json, after: parsed.data as unknown as Json },
      ip: getClientIp(request),
    });
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return apiError('api/mission-control/rep-payouts', err, 500);
  }
}
