import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { DEFAULT_BOOKING_WINDOWS, getBookingWindowSettings, saveBookingWindowSettings } from '@/lib/booking-windows';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/** Stops per window and when a window closes (client 2026-12-02). Admin only. */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

const Schema = z.object({
  stopsPerDriver: z.number().int().min(1).max(100),
  drivers: z.number().int().min(1).max(50),
  closeMinutes: z.number().int().min(0).max(150),
});

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    return NextResponse.json(isSupabaseConfigured() ? await getBookingWindowSettings(createAdminClient()) : DEFAULT_BOOKING_WINDOWS);
  } catch (err: unknown) {
    return apiError('api/mission-control/booking-windows', err, 500);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const parsed = Schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Stops 1-100, drivers 1-50, minutes 0-150.' }, { status: 400 });
    if (!isSupabaseConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    await saveBookingWindowSettings(supabase, parsed.data, auth.customer?.email || 'admin');
    await recordAdminAction(supabase, {
      actor: auth.customer,
      action: 'booking_windows.update',
      targetType: 'settings',
      targetId: 'booking_windows',
      details: { ...parsed.data },
      ip: getClientIp(request),
    });
    return NextResponse.json({ success: true, ...parsed.data });
  } catch (err: unknown) {
    return apiError('api/mission-control/booking-windows', err, 500);
  }
}
