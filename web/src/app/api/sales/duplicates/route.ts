import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { duplicatePair, mergeProspects, notADuplicate } from '@/lib/sales-duplicates';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/**
 * Possible duplicates (docs/phase-2/data-model.md "Duplicate checks", AT-4, AT-16). Sales
 * managers and the owner; rules in lib/sales-duplicates.ts and merge_prospects().
 *
 * GET ?id=: the flagged prospect and the one it matches, side by side.
 * POST { action: 'merge', keep_id, remove_id }: one record out of two, all or nothing.
 * POST { action: 'not_duplicate', prospect_id, other_id }: the flag is cleared.
 * Both actions are audit-logged.
 */
export const dynamic = 'force-dynamic';

const ActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('merge'), keep_id: z.string().uuid(), remove_id: z.string().uuid() }),
  z.object({ action: z.literal('not_duplicate'), prospect_id: z.string().uuid(), other_id: z.string().uuid() }),
]);

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-duplicates' });
    if (guard.error) return guard.error;
    const id = z.string().uuid().safeParse(new URL(request.url).searchParams.get('id'));
    if (!id.success || !isSalesDbConfigured()) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
    const pair = await duplicatePair(createAdminClient(), id.data);
    return pair ? NextResponse.json(pair) : NextResponse.json({ error: 'This duplicate has already been dealt with.' }, { status: 404 });
  } catch (err: unknown) {
    return apiError('api/sales/duplicates', err, 500);
  }
}

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-duplicates-post', max: 60 });
    if (guard.error) return guard.error;
    const parsed = ActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Choose the record to keep.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ ok: true, mock: true });
    const input = parsed.data;
    const supabase = createAdminClient();
    const by = { actor: guard.caller, ip: getClientIp(request) };
    const problem =
      input.action === 'merge' ? await mergeProspects(supabase, input.keep_id, input.remove_id, by) : await notADuplicate(supabase, input.prospect_id, input.other_id, by);
    return problem ? NextResponse.json({ error: problem }, { status: 409 }) : NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return apiError('api/sales/duplicates', err, 500);
  }
}
