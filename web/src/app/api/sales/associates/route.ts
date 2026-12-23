import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { isPlanDate } from '@/lib/sales-assignments';
import { payoutWeekOf } from '@/lib/rep-payouts';
import { assignmentHistory, teamWeek } from '@/lib/sales-report';
import { addDaysToDate } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * Performance per associate for one payout week (docs/phase-2/screens.md "Associates", AT-15).
 * Paid orders and commission are the weekly payout report's own figures. `?history=ID` gives one
 * associate's planned days instead. Sales managers and the owner; read only.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-associates', max: 60 });
    if (guard.error) return guard.error;
    const params = new URL(request.url).searchParams;
    const history = params.get('history');
    if (history !== null) {
      if (!z.string().uuid().safeParse(history).success) return NextResponse.json({ error: 'Choose an associate.' }, { status: 400 });
      return NextResponse.json({ days: isSalesDbConfigured() ? await assignmentHistory(createAdminClient(), history) : [] });
    }
    const asked = params.get('week');
    const thisWeek = payoutWeekOf(new Date());
    const week = isPlanDate(asked) ? payoutWeekOf(`${asked}T18:00:00Z`) : thisWeek;
    const shape = { week, weekEnd: addDaysToDate(week, 6), thisWeek };
    if (!isSalesDbConfigured()) return NextResponse.json({ ...shape, associates: [], testLeftOut: 0 });
    const { lines, testLeftOut } = await teamWeek(createAdminClient(), week);
    return NextResponse.json({ ...shape, associates: lines, testLeftOut });
  } catch (err: unknown) {
    return apiError('api/sales/associates', err, 500);
  }
}
