import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { allRows } from '@/lib/supabase/all-rows';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { doorKeyOf, latestVisits, sortDoors, type VisitRow, type WalkArea } from '@/lib/walk-list';
import { texasDate } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * Today's walk list (lib/walk-list.ts): the doors of each area the signed-in associate is
 * planned in today, with the latest visit at each and whether it's on the do-not-knock list.
 * Nothing in the request chooses whose day or which area it is. Doors are addresses (and a
 * business's name): no person's details, no notes, and not who visited.
 */
export const dynamic = 'force-dynamic';

const KEYS_PER_QUERY = 50;
type Admin = ReturnType<typeof createAdminClient>;

async function inChunks<T>(keys: string[], read: (part: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const parts: string[][] = [];
  for (let i = 0; i < keys.length; i += KEYS_PER_QUERY) parts.push(keys.slice(i, i + KEYS_PER_QUERY));
  const answers = await Promise.all(parts.map((p) => read(p)));
  return answers.flatMap((a) => {
    if (a.error) throw a.error;
    return a.data || [];
  });
}

async function visitsAt(supabase: Admin, homeKeys: string[]): Promise<VisitRow[]> {
  return inChunks(homeKeys, (part) =>
    supabase.from('sales_visits').select('street, unit, zip, outcome, recorded_at').in('home_key', part).order('recorded_at', { ascending: false }).limit(1000)
  );
}

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-walk-list' });
    if (guard.error) return guard.error;
    const date = texasDate();
    if (!isSalesDbConfigured()) return NextResponse.json({ date, areas: [] });

    const supabase = createAdminClient();
    const { data: plans, error: planErr } = await supabase
      .from('sales_assignments')
      .select('neighbourhood_id')
      .eq('associate_id', guard.caller.id)
      .eq('assignment_date', date)
      .not('neighbourhood_id', 'is', null);
    if (planErr) throw planErr;
    const areaIds = [...new Set((plans || []).map((p) => p.neighbourhood_id as string))];
    if (areaIds.length === 0) return NextResponse.json({ date, areas: [] });

    const [areas, doors] = await Promise.all([
      supabase.from('neighbourhoods').select('id, name, territory_id, zips').in('id', areaIds).order('name'),
      allRows<{ id: string; neighbourhood_id: string; street: string; unit: string | null; zip: string; block: number | null; kind: string; business_name: string | null; home_key: string }>((a, b) =>
        supabase.from('doors').select('id, neighbourhood_id, street, unit, zip, block, kind, business_name, home_key').in('neighbourhood_id', areaIds).eq('active', true).order('id').range(a, b)
      ),
    ]);
    if (areas.error) throw areas.error;

    const homeKeys = [...new Set(doors.map((d) => d.home_key))];
    const [visits, stopped] = await Promise.all([
      visitsAt(supabase, homeKeys),
      inChunks<{ value: string }>(homeKeys, (part) => supabase.from('contact_suppressions').select('value').eq('kind', 'address').in('value', part)),
    ]);
    const latest = latestVisits(visits, texasDate);
    const doNotKnock = new Set(stopped.map((s) => s.value));

    const result: WalkArea[] = (areas.data || []).map((area) => ({
      id: area.id,
      name: area.name,
      territory_id: area.territory_id,
      zips: area.zips || [],
      doors: sortDoors(
        doors
          .filter((d) => d.neighbourhood_id === area.id)
          .map((d) => {
            const last = latest.get(doorKeyOf(d));
            return {
              id: d.id,
              street: d.street,
              unit: d.unit,
              zip: d.zip,
              block: d.block,
              kind: d.kind === 'business' ? ('business' as const) : ('home' as const),
              business_name: d.business_name,
              last: last ? { outcome: last.outcome, date: last.date } : null,
              // The do-not-knock list goes by the looser address, so when in doubt the door is marked.
              // Only the list decides: an address taken off it can be knocked again
              dnk: doNotKnock.has(d.home_key),
            };
          })
      ),
    }));
    return NextResponse.json({ date, areas: result });
  } catch (err: unknown) {
    return apiError('api/field/walk-list', err, 500);
  }
}
