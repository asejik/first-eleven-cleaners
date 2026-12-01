import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { getPlantAddress, savePlantAddress } from '@/lib/route-plan';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/** The plant address the driver's run starts and ends at (client 2026-12-01). Admin only. */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

const PlantSchema = z.object({ address: z.string().trim().max(300) });

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    return NextResponse.json({ address: isSupabaseConfigured() ? await getPlantAddress(createAdminClient()) : '' });
  } catch (err: unknown) {
    return apiError('api/mission-control/plant', err, 500);
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const parsed = PlantSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Enter the plant street address, up to 300 characters.' }, { status: 400 });
    if (!isSupabaseConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    await savePlantAddress(supabase, parsed.data.address, auth.customer?.email || 'admin');
    await recordAdminAction(supabase, {
      actor: auth.customer,
      action: 'route_plant.update',
      targetType: 'settings',
      targetId: 'route_plant',
      details: { ...parsed.data },
      ip: getClientIp(request),
    });
    return NextResponse.json({ success: true, ...parsed.data });
  } catch (err: unknown) {
    return apiError('api/mission-control/plant', err, 500);
  }
}
