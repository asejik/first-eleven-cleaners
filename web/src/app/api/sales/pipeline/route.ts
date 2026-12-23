import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { loadPipeline } from '@/lib/sales-overview';
import { PROSPECT_STAGES } from '@/lib/sales-prospects';
import { apiError } from '@/lib/api-errors';

/**
 * Prospects by stage, then first order, second order and Routine (docs/phase-2/screens.md
 * "Pipeline"). The list for a stage comes from /api/sales/prospects?stage=. Sales managers and
 * the owner; read only.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-pipeline', max: 60 });
    if (guard.error) return guard.error;
    if (!isSalesDbConfigured()) {
      return NextResponse.json({
        stages: PROSPECT_STAGES.map((s) => ({ key: s.key, label: s.label, count: 0 })), testsShown: true, testLeftOut: 0,
        next: { won: 0, fromProspect: 0, paid: 0, second: 0, stillOpen: 0, routine: 0 },
      });
    }
    return NextResponse.json(await loadPipeline(createAdminClient()));
  } catch (err: unknown) {
    return apiError('api/sales/pipeline', err, 500);
  }
}
