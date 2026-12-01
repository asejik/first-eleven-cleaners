import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { cronAuthorized } from '@/lib/cron-auth';
import { sendMorningStops } from '@/lib/staff-alerts';
import { apiError } from '@/lib/api-errors';

/**
 * The morning text with the day's stops (client 2026-12-01). Vercel Cron calls it at 11:00 UTC
 * (6 AM Dallas in summer, 5 AM in winter; on the Hobby plan a job can start up to an hour
 * late, so it lands before the 7:30 pickups; vercel.json). Fails closed without CRON_SECRET.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await sendMorningStops(createAdminClient())) });
  } catch (err: unknown) {
    return apiError('api/cron/morning-stops', err, 500);
  }
}
