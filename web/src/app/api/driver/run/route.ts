import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { getRun, saveManualRun } from '@/lib/route-plan';
import { apiError } from '@/lib/api-errors';

/** Today's run in driving order (client 2026-12-01): read it, move a stop, or plan it again. */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

const EMPTY = { stops: [], manual: false, planned: false, plantSet: false };

const BodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('move'), ids: z.array(z.guid()).max(200) }),
  z.object({ action: z.literal('replan') }),
]);

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['driver', 'admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    if (!isSupabaseConfigured() || !auth.customer) return NextResponse.json(EMPTY);
    return NextResponse.json(await getRun(createAdminClient(), { id: auth.customer.id, isAdmin: auth.customer.role === 'admin' }));
  } catch (err: unknown) {
    return apiError('api/driver/run', err, 500);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await verifyApiAuth(['driver', 'admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Please try that again.' }, { status: 400 });
    if (!isSupabaseConfigured() || !auth.customer) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const driver = { id: auth.customer.id, isAdmin: auth.customer.role === 'admin' };
    const run = parsed.data.action === 'move' ? await saveManualRun(supabase, driver, parsed.data.ids) : await getRun(supabase, driver, { replan: true });
    return NextResponse.json(run);
  } catch (err: unknown) {
    return apiError('api/driver/run', err, 500);
  }
}
