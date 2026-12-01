import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { getStaffAlertSettings, saveStaffAlertSettings } from '@/lib/staff-alerts';
import { phoneSchema } from '@/lib/phone';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/** Who gets the booking and morning texts (client 2026-12-01). Admin only; saves are audited. */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

const optionalPhone = z.union([z.literal(''), phoneSchema]);
const SettingsSchema = z.object({ ownerPhone: optionalPhone, driverPhone: optionalPhone });

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    if (!isSupabaseConfigured()) return NextResponse.json({ ownerPhone: '', driverPhone: '' });
    return NextResponse.json(await getStaffAlertSettings(createAdminClient()));
  } catch (err: unknown) {
    return apiError('api/mission-control/alerts', err, 500);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const parsed = SettingsSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Enter a valid mobile number, or leave it blank.' }, { status: 400 });
    if (!isSupabaseConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    await saveStaffAlertSettings(supabase, parsed.data, auth.customer?.email || 'admin');
    await recordAdminAction(supabase, {
      actor: auth.customer,
      action: 'staff_alerts.update',
      targetType: 'settings',
      targetId: 'staff_alerts',
      details: { ...parsed.data },
      ip: getClientIp(request),
    });
    return NextResponse.json({ success: true, ...parsed.data });
  } catch (err: unknown) {
    return apiError('api/mission-control/alerts', err, 500);
  }
}
