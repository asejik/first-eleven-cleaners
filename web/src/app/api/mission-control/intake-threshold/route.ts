import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { DEFAULT_INTAKE_THRESHOLD, getIntakeThreshold, saveIntakeThreshold } from '@/lib/intake-threshold';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/** How far above the estimate intake needs a note or photo (client 2026-12-01). Admin only. */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

const ThresholdSchema = z.object({ percent: z.number().min(0).max(1000).nullable(), dollars: z.number().min(0).max(10000).nullable() });

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    if (!isSupabaseConfigured()) return NextResponse.json(DEFAULT_INTAKE_THRESHOLD);
    return NextResponse.json(await getIntakeThreshold(createAdminClient()));
  } catch (err: unknown) {
    return apiError('api/mission-control/intake-threshold', err, 500);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const parsed = ThresholdSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Enter a percentage or dollar amount of 0 or more, or leave it blank.' }, { status: 400 });
    if (!isSupabaseConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    await saveIntakeThreshold(supabase, parsed.data, auth.customer?.email || 'admin');
    await recordAdminAction(supabase, {
      actor: auth.customer,
      action: 'intake_threshold.update',
      targetType: 'settings',
      targetId: 'intake_threshold',
      details: { ...parsed.data },
      ip: getClientIp(request),
    });
    return NextResponse.json({ success: true, ...parsed.data });
  } catch (err: unknown) {
    return apiError('api/mission-control/intake-threshold', err, 500);
  }
}
