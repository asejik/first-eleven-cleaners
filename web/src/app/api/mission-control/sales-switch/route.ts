import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { DEFAULT_SALES_SWITCH, getSalesSwitch, saveSalesSwitch } from '@/lib/sales-switch';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/** The Phase 2 switch: off, field test (named staff) or on. Admin only. */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

const Schema = z.object({
  mode: z.enum(['off', 'field_test', 'on']),
  testers: z.array(z.string().uuid()).max(50),
});

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    return NextResponse.json(isSupabaseConfigured() ? await getSalesSwitch(createAdminClient()) : DEFAULT_SALES_SWITCH);
  } catch (err: unknown) {
    return apiError('api/mission-control/sales-switch', err, 500);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const parsed = Schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Choose off, field test or on.' }, { status: 400 });
    if (!isSupabaseConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const settings = { mode: parsed.data.mode, testers: [...new Set(parsed.data.testers)] };
    await saveSalesSwitch(supabase, settings, auth.customer?.email || 'admin');
    await recordAdminAction(supabase, {
      actor: auth.customer,
      action: 'sales_switch.update',
      targetType: 'settings',
      targetId: 'sales_switch',
      details: { ...settings },
      ip: getClientIp(request),
    });
    return NextResponse.json({ success: true, ...settings });
  } catch (err: unknown) {
    return apiError('api/mission-control/sales-switch', err, 500);
  }
}
