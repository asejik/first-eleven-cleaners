import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { listProspects, prospectFilters, prospectsCsv } from '@/lib/sales-prospect-list';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { texasDate } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * The team's prospects for the Sales Command Center (docs/phase-2/screens.md "Prospects", AT-3,
 * AT-4). Sales managers and the owner. With a search (?q=), a stage (?stage=) and the possible
 * duplicates only (?duplicates=1); rules in lib/sales-prospect-list.ts.
 * ?format=csv: every match as a spreadsheet, audit-logged with the filters and the row count (AT-16).
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const csv = params.get('format') === 'csv';
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, csv ? { bucket: 'prospects-csv', max: 10 } : { bucket: 'prospects' });
    if (guard.error) return guard.error;
    const filters = prospectFilters(params);
    if (!isSalesDbConfigured()) {
      return csv ? NextResponse.json({ error: 'No prospects to export in mock mode.' }, { status: 503 }) : NextResponse.json({ prospects: [], limited: false });
    }

    const supabase = createAdminClient();
    if (!csv) return NextResponse.json(await listProspects(supabase, filters));

    const file = await prospectsCsv(supabase, filters);
    await recordAdminAction(supabase, {
      actor: guard.caller,
      action: 'sales.prospects.export',
      targetType: 'prospects',
      targetId: 'csv',
      // Not what was searched for: it's often a name, and this log can't be edited (privacy requests)
      details: { rows: file.count, searched: Boolean(filters.q) || undefined, stage: filters.stage || undefined, duplicates_only: filters.duplicates || undefined },
      ip: getClientIp(request),
    });
    return new NextResponse(file.csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="prospects-${texasDate()}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: unknown) {
    return apiError('api/sales/prospects', err, 500);
  }
}
