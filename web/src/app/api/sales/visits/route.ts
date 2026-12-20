import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { isPlanDate } from '@/lib/sales-assignments';
import { countVisits } from '@/lib/sales-visits';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * Visits for one Dallas day across the team (AT-2: "the manager sees it"): doors and outcomes per
 * associate against their targets, and the latest visits. Sales managers and the owner. Field-test
 * records are included and marked, so the field test can be watched live.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'visits' });
    if (guard.error) return guard.error;
    const asked = new URL(request.url).searchParams.get('date');
    const date = isPlanDate(asked) ? asked : texasDate();
    if (!isSalesDbConfigured()) return NextResponse.json({ date, associates: [], latest: [] });
    const supabase = createAdminClient();
    const [visits, assignments, associates] = await Promise.all([
      supabase
        .from('sales_visits')
        .select('id, associate_id, street, unit, zip, outcome, notes, is_test, recorded_at')
        .gte('recorded_at', texasDayStartUtc(date))
        .lt('recorded_at', texasDayStartUtc(addDaysToDate(date, 1)))
        .order('recorded_at', { ascending: false })
        .limit(5000),
      supabase.from('sales_assignments').select('associate_id, target_doors, target_prospects, target_bookings').eq('assignment_date', date),
      supabase.from('customers').select('id, full_name').eq('role', 'rep'),
    ]);
    for (const r of [visits, assignments, associates]) if (r.error) throw r.error;

    const rows = visits.data || [];
    const names = new Map((associates.data || []).map((a) => [a.id, a.full_name]));
    const ids = new Set([...rows.map((v) => v.associate_id), ...(assignments.data || []).map((a) => a.associate_id)]);
    const summary = [...ids].map((id) => {
      const target = (assignments.data || []).find((a) => a.associate_id === id);
      const mine = rows.filter((v) => v.associate_id === id);
      return {
        associate_id: id,
        name: names.get(id) ?? 'Staff member',
        ...countVisits(mine),
        target_doors: target?.target_doors ?? 0,
        last_visit_at: mine[0]?.recorded_at ?? null,
      };
    });
    summary.sort((a, b) => b.doors - a.doors || a.name.localeCompare(b.name));

    return NextResponse.json({
      date,
      associates: summary,
      latest: rows.slice(0, 50).map((v) => ({ ...v, associate_name: names.get(v.associate_id) ?? 'Staff member' })),
    });
  } catch (err: unknown) {
    return apiError('api/sales/visits', err, 500);
  }
}
