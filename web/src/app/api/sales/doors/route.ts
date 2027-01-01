import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { allRows } from '@/lib/supabase/all-rows';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { DoorImportSchema, checkDoors, keepWhatIsBlank, type DoorToSave } from '@/lib/door-lists';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/**
 * Door lists (lib/door-lists.ts): the doors of each area. Sales managers and the owner.
 * GET: how many doors and blocks each area has.
 * POST: a pasted or uploaded list for one territory. Every row is checked here again; without
 * `save` nothing is written and the answer says what would be added, updated and refused. With
 * `save`, the rows that pass are saved (the same address again updates its door) and the load
 * is audit-logged with its counts.
 */
export const dynamic = 'force-dynamic';

type Admin = ReturnType<typeof createAdminClient>;
const KEYS_PER_QUERY = 200;
const ROWS_PER_WRITE = 500;

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'doors' });
    if (guard.error) return guard.error;
    if (!isSalesDbConfigured()) return NextResponse.json({ areas: {} });
    const supabase = createAdminClient();
    const rows = await allRows<{ neighbourhood_id: string; block: number | null }>((a, b) =>
      supabase.from('doors').select('id, neighbourhood_id, block').eq('active', true).order('id').range(a, b)
    );
    const blocks = new Map<string, Set<number>>();
    const areas: Record<string, { doors: number; blocks: number }> = {};
    for (const r of rows) {
      const area = (areas[r.neighbourhood_id] ??= { doors: 0, blocks: 0 });
      area.doors += 1;
      if (r.block !== null) {
        const set = blocks.get(r.neighbourhood_id) ?? new Set<number>();
        set.add(r.block);
        blocks.set(r.neighbourhood_id, set);
        area.blocks = set.size;
      }
    }
    return NextResponse.json({ areas });
  } catch (err: unknown) {
    return apiError('api/sales/doors', err, 500);
  }
}

type Existing = { door_key: string; block: number | null; kind: string; business_name: string | null };

/** The doors these addresses already are, with what a reload must not wipe. */
async function existingDoors(supabase: Admin, ready: DoorToSave[]): Promise<Map<string, Existing>> {
  const found = new Map<string, Existing>();
  for (let i = 0; i < ready.length; i += KEYS_PER_QUERY) {
    const { data, error } = await supabase.from('doors').select('door_key, block, kind, business_name').in('door_key', ready.slice(i, i + KEYS_PER_QUERY).map((d) => d.door_key));
    if (error) throw error;
    for (const r of data || []) found.set(r.door_key, r);
  }
  return found;
}

async function inChunks<T>(rows: T[], write: (part: T[]) => PromiseLike<{ error: unknown }>) {
  for (let i = 0; i < rows.length; i += ROWS_PER_WRITE) {
    const { error } = await write(rows.slice(i, i + ROWS_PER_WRITE));
    if (error) throw error;
  }
}

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'doors-write', max: 20 });
    if (guard.error) return guard.error;
    const parsed = DoorImportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Choose a territory and give between 1 and 5,000 rows.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const { territory_id, doors, save } = parsed.data;

    const [territory, zips, areas] = await Promise.all([
      supabase.from('territories').select('id').eq('id', territory_id).maybeSingle(),
      supabase.from('territory_zips').select('zip').eq('territory_id', territory_id),
      supabase.from('neighbourhoods').select('id, name, zips, active').eq('territory_id', territory_id),
    ]);
    for (const r of [territory, zips, areas]) if (r.error) throw r.error;
    if (!territory.data) return NextResponse.json({ error: 'Choose a territory.' }, { status: 400 });

    const { ready, refused } = checkDoors(doors, territory_id, new Set((zips.data || []).map((z) => z.zip)), areas.data || []);
    const existing = await existingDoors(supabase, ready);
    const updated = ready.filter((d) => existing.has(d.door_key)).length;
    const summary = { added: ready.length - updated, updated, refused };
    if (!save) return NextResponse.json({ saved: false, ...summary });

    const now = new Date().toISOString();
    const address = (d: DoorToSave) => ({ territory_id, neighbourhood_id: d.neighbourhood_id, street: d.street, unit: d.unit, zip: d.zip, door_key: d.door_key, home_key: d.home_key, updated_at: now });
    const fresh = ready
      .filter((d) => !existing.has(d.door_key))
      .map((d) => ({ ...address(d), block: d.block, kind: d.kind, business_name: d.business_name, active: true, created_by: guard.caller.id }));
    // A door already loaded keeps what this list leaves blank (its block, its type and name), who
    // first loaded it, and whether it is switched off
    const again = ready
      .filter((d) => existing.has(d.door_key))
      .map((d) => ({ ...address(d), ...keepWhatIsBlank(d, existing.get(d.door_key)!) }));
    await inChunks(fresh, (part) => supabase.from('doors').upsert(part, { onConflict: 'door_key' }));
    await inChunks(again, (part) => supabase.from('doors').upsert(part, { onConflict: 'door_key' }));
    await recordAdminAction(supabase, {
      actor: guard.caller,
      action: 'sales.doors.import',
      targetType: 'doors',
      targetId: territory_id,
      details: { added: summary.added, updated, refused: refused.length },
      ip: getClientIp(request),
    });
    return NextResponse.json({ saved: true, ...summary });
  } catch (err: unknown) {
    return apiError('api/sales/doors', err, 500);
  }
}
