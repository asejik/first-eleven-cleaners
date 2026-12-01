import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { cronAuthorized } from '@/lib/cron-auth';
import { sendMorningStops } from '@/lib/staff-alerts';
import { apiError } from '@/lib/api-errors';
import { texasDateTime } from '@/lib/texas-time';

/**
 * The morning text with the day's stops, at 6:30 AM Dallas (client 2026-12-01). vercel.json
 * calls it at both 11:30 and 12:30 UTC; only the call that falls in the 6 AM hour in Dallas
 * sends (11:30 in summer, 12:30 in winter). Fails closed without CRON_SECRET.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (Math.floor(texasDateTime().minutes / 60) !== 6) {
    return NextResponse.json({ ok: true, skipped: 'not 6:30 AM in Dallas' });
  }
  try {
    return NextResponse.json({ ok: true, ...(await sendMorningStops(createAdminClient())) });
  } catch (err: unknown) {
    return apiError('api/cron/morning-stops', err, 500);
  }
}
