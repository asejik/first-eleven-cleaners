import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { isPlanDate } from '@/lib/sales-assignments';
import { countVisits } from '@/lib/sales-visits';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { visitExportFilters, visitsCsv } from '@/lib/sales-visits-export';

/**
 * Visits for one Dallas day across the team (AT-2: "the manager sees it"): doors and outcomes per
 * associate against their targets, and the latest visits. Sales managers and the owner. Field-test
 * records are included and marked, so the field test can be watched live.
 * ?format=csv&from=&to=&associate=&area=: the visits of those days as a spreadsheet, audit-logged.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const csv = params.get('format') === 'csv';
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, csv ? { bucket: 'visits-csv', max: 10 } : { bucket: 'visits' });
    if (guard.error) return guard.error;
    if (csv) {
      if (!isSalesDbConfigured()) return NextResponse.json({ error: 'No visits to export in mock mode.' }, { status: 503 });
      const supabase = createAdminClient();
      const filters = visitExportFilters(params);
      const file = await visitsCsv(supabase, filters);
      await recordAdminAction(supabase, {
        actor: guard.caller,
        action: 'sales.visits.export',
        targetType: 'sales_visits',
        targetId: 'csv',
        details: { rows: file.count, from: filters.from, to: filters.to, associate: filters.associate || undefined, area: filters.area || undefined },
        ip: getClientIp(request),
      });
      return new NextResponse(file.csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="visits-${filters.from}-to-${filters.to}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    const asked = params.get('date');
    const date = isPlanDate(asked) ? asked : texasDate();
    if (!isSalesDbConfigured()) return NextResponse.json({ date, associates: [], latest: [], team: [], areas: [] });
    const supabase = createAdminClient();
    const [visits, assignments, associates, areas] = await Promise.all([
      supabase
        .from('sales_visits')
        .select('id, associate_id, street, unit, zip, outcome, notes, is_test, recorded_at')
        .gte('recorded_at', texasDayStartUtc(date))
        .lt('recorded_at', texasDayStartUtc(addDaysToDate(date, 1)))
        .order('recorded_at', { ascending: false })
        .limit(5000),
      supabase.from('sales_assignments').select('associate_id, target_doors, target_prospects, target_bookings').eq('assignment_date', date),
      supabase.from('customers').select('id, full_name').eq('role', 'rep').order('full_name'),
      supabase.from('neighbourhoods').select('id, territory_id, name').eq('active', true).order('territory_id').order('name'),
    ]);
    for (const r of [visits, assignments, associates, areas]) if (r.error) throw r.error;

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
      // For the export's filters
      team: (associates.data || []).map((a) => ({ id: a.id, name: a.full_name })),
      areas: (areas.data || []).map((a) => ({ id: a.id, name: `${a.territory_id} ${a.name}` })),
    });
  } catch (err: unknown) {
    return apiError('api/sales/visits', err, 500);
  }
}
