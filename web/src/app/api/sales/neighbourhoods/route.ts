import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { NeighbourhoodSchema, zipsOutsideTerritory } from '@/lib/sales-assignments';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/**
 * Neighbourhoods (docs/phase-2/data-model.md): named areas inside a territory, used by the daily
 * plan. Sales managers and the owner. Every ZIP must belong to the territory. Changes are
 * audit-logged; a neighbourhood is switched off, never deleted, so past assignments keep it.
 */
export const dynamic = 'force-dynamic';

const Patch = NeighbourhoodSchema.partial().extend({ id: z.string().uuid() });

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'neighbourhoods' });
    if (guard.error) return guard.error;
    if (!isSalesDbConfigured()) return NextResponse.json({ neighbourhoods: [], territories: [] });
    const supabase = createAdminClient();
    const [{ data: neighbourhoods, error }, { data: territories, error: tErr }] = await Promise.all([
      supabase.from('neighbourhoods').select('id, territory_id, name, zips, notes, active').order('territory_id').order('name'),
      supabase.from('territories').select('id, name').order('id'),
    ]);
    if (error) throw error;
    if (tErr) throw tErr;
    return NextResponse.json({ neighbourhoods: neighbourhoods || [], territories: territories || [] });
  } catch (err: unknown) {
    return apiError('api/sales/neighbourhoods', err, 500);
  }
}

async function zipProblem(supabase: ReturnType<typeof createAdminClient>, territoryId: string, zips: string[]): Promise<string | null> {
  const { data: territory } = await supabase.from('territories').select('id').eq('id', territoryId).maybeSingle();
  if (!territory) return 'Choose a territory.';
  if (zips.length === 0) return null;
  const { data, error } = await supabase.from('territory_zips').select('zip').eq('territory_id', territoryId);
  if (error) throw error;
  const outside = zipsOutsideTerritory(zips, (data || []).map((r) => r.zip));
  return outside.length ? `Not in territory ${territoryId}: ${outside.join(', ')}.` : null;
}

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'neighbourhoods-write', max: 30 });
    if (guard.error) return guard.error;
    const parsed = NeighbourhoodSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Give the area a name, a territory and 5-digit ZIPs.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const zips = [...new Set(parsed.data.zips)];
    const problem = await zipProblem(supabase, parsed.data.territory_id, zips);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const { data, error } = await supabase
      .from('neighbourhoods')
      .insert({ ...parsed.data, zips, notes: parsed.data.notes || null, created_by: guard.caller.id })
      .select('id, territory_id, name, zips, notes, active')
      .single();
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'That territory already has an area with this name.' }, { status: 409 });
      throw error;
    }
    await recordAdminAction(supabase, {
      actor: guard.caller,
      action: 'sales.neighbourhood.create',
      targetType: 'neighbourhood',
      targetId: data.id,
      details: { territory_id: data.territory_id, name: data.name, zips: data.zips },
      ip: getClientIp(request),
    });
    return NextResponse.json({ neighbourhood: data });
  } catch (err: unknown) {
    return apiError('api/sales/neighbourhoods', err, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'neighbourhoods-write', max: 30 });
    if (guard.error) return guard.error;
    const parsed = Patch.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Check the name and the ZIPs.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const { id, ...changes } = parsed.data;
    const { data: current } = await supabase.from('neighbourhoods').select('id, territory_id, zips').eq('id', id).maybeSingle();
    if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (changes.zips) changes.zips = [...new Set(changes.zips)];
    if (changes.zips || changes.territory_id) {
      const problem = await zipProblem(supabase, changes.territory_id ?? current.territory_id, changes.zips ?? current.zips);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    }
    const { data, error } = await supabase.from('neighbourhoods').update(changes).eq('id', id).select('id, territory_id, name, zips, notes, active').single();
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'That territory already has an area with this name.' }, { status: 409 });
      throw error;
    }
    await recordAdminAction(supabase, {
      actor: guard.caller,
      action: 'sales.neighbourhood.update',
      targetType: 'neighbourhood',
      targetId: id,
      details: { ...changes },
      ip: getClientIp(request),
    });
    return NextResponse.json({ neighbourhood: data });
  } catch (err: unknown) {
    return apiError('api/sales/neighbourhoods', err, 500);
  }
}
