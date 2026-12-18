import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { buildCardReport, loadCardReport, CARD_REPORT_DAYS } from '@/lib/card-report';
import { apiError } from '@/lib/api-errors';

/**
 * The $15 card per rep (client 2026-12-18). GET ?days=7|30|90|0 (0: since the start; default
 * 30). Admin only.
 */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const asked = Number(new URL(request.url).searchParams.get('days') ?? 30);
    const days = (CARD_REPORT_DAYS as readonly number[]).includes(asked) ? asked : 30;
    if (!isSupabaseConfigured()) return NextResponse.json(buildCardReport({ reps: [], orders: [], referrals: [] }, days));
    return NextResponse.json(await loadCardReport(createAdminClient(), days));
  } catch (err: unknown) {
    return apiError('api/mission-control/card-report', err, 500);
  }
}
