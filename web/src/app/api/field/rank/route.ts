import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { payoutWeekOf } from '@/lib/rep-payouts';
import { rankOf, teamWeek } from '@/lib/sales-report';
import { apiError } from '@/lib/api-errors';

/**
 * The signed-in associate's place in the team this week, with their own counts (docs/phase-2/
 * screens.md "My earnings"; access.md: "Rank and counts only, no pay"). Paid orders are what
 * commission is paid on, so nobody else's name or counts are returned.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-rank', max: 30 });
    if (guard.error) return guard.error;
    if (!isSalesDbConfigured()) return NextResponse.json({ standing: { rank: null, of: 1, doors: 0, prospects: 0, bookings: 0, paid: 0 } });
    const { lines, team } = await teamWeek(createAdminClient(), payoutWeekOf(new Date()));
    return NextResponse.json({ standing: rankOf(lines, team, guard.caller.id) });
  } catch (err: unknown) {
    return apiError('api/field/rank', err, 500);
  }
}
