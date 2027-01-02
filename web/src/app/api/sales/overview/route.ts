import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { MISSION_TARGET, OVERVIEW_PERIODS, loadOverview, periodDays, type OverviewPeriod } from '@/lib/sales-overview';
import { PROSPECT_STAGES } from '@/lib/sales-prospects';
import { addDaysToDate, texasDate } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * The Command Center's Overview (docs/phase-2/screens.md): Mission 1,000, the period's counts,
 * this week's associates, and what needs the manager. Sales managers and the owner; read only.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-overview', max: 60 });
    if (guard.error) return guard.error;
    const asked = new URL(request.url).searchParams.get('period') as OverviewPeriod;
    const period = OVERVIEW_PERIODS.includes(asked) ? asked : 'week';
    if (!isSalesDbConfigured()) {
      const today = texasDate();
      return NextResponse.json({
        period, ...periodDays(period, today), today, tomorrow: addDaysToDate(today, 1), mission: { count: 0, target: MISSION_TARGET },
        totals: { doors: 0, prospects: 0, bookings: 0, paid: 0, overdue: 0 }, associates: [],
        stages: PROSPECT_STAGES.map((s) => ({ key: s.key, label: s.label, count: 0 })), territories: [], needs: { duplicates: 0, overdue: 0, stock: [], unplanned: [] },
      });
    }
    return NextResponse.json(await loadOverview(createAdminClient(), period));
  } catch (err: unknown) {
    return apiError('api/sales/overview', err, 500);
  }
}
