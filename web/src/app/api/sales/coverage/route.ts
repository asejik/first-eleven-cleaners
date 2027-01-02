import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { allRows } from '@/lib/supabase/all-rows';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { areaCoverage, countCoverage, type CoverageDoor } from '@/lib/door-coverage';
import { doorKeyOf, latestVisits, type VisitRow } from '@/lib/walk-list';
import { texasDate } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * Coverage (lib/door-coverage.ts): for one territory, how many of each area's and block's doors
 * have been knocked, are due a second visit, or nobody has been to. Sales managers and the
 * owner. Counts only: no address, no person and no associate is in the answer.
 *
 * A door's visit is found the way the walk list finds it (the latest visit by anyone at that
 * exact address), so the two screens agree. Every visit counts, the field test's included: the
 * door was knocked whoever was being tested.
 */
export const dynamic = 'force-dynamic';

const ZIPS_PER_QUERY = 100;

type Door = { id: string; neighbourhood_id: string; street: string; unit: string | null; zip: string; block: number | null; home_key: string };

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'coverage' });
    if (guard.error) return guard.error;
    const today = texasDate();
    const asked = new URL(request.url).searchParams.get('territory') || '';
    if (!isSalesDbConfigured()) return NextResponse.json({ today, territory: null, territories: [], total: countCoverage([]), areas: [] });

    const supabase = createAdminClient();
    const [read, names, areas] = await Promise.all([
      allRows<Door>((a, b) =>
        supabase.from('doors').select('id, neighbourhood_id, street, unit, zip, block, home_key').eq('active', true).order('id').range(a, b)
      ),
      supabase.from('territories').select('id, name').order('id'),
      allRows<{ id: string; name: string; active: boolean; territory_id: string }>((a, b) =>
        supabase.from('neighbourhoods').select('id, name, active, territory_id').order('id').range(a, b)
      ),
    ]);
    if (names.error) throw names.error;
    // A door list loaded while this reads can move a page's edge: each door counts once
    const doors = [...new Map(read.map((d) => [d.id, d])).values()];
    // A door is in its area's territory, as the area is now: an area moved to another territory
    // takes its doors with it, so the areas always add up to the total
    const territoryOf = new Map(areas.map((a) => [a.id, a.territory_id]));

    // Only territories with a door list can be chosen; the first one is shown until one is picked
    const perTerritory = new Map<string, number>();
    for (const d of doors) {
      const t = territoryOf.get(d.neighbourhood_id);
      if (t) perTerritory.set(t, (perTerritory.get(t) ?? 0) + 1);
    }
    const territories = (names.data || []).filter((t) => perTerritory.has(t.id)).map((t) => ({ id: t.id, name: t.name, doors: perTerritory.get(t.id)! }));
    const territory = territories.find((t) => t.id === asked)?.id ?? territories[0]?.id ?? null;
    if (!territory) return NextResponse.json({ today, territory: null, territories, total: countCoverage([]), areas: [] });

    const mine = doors.filter((d) => territoryOf.get(d.neighbourhood_id) === territory);
    const zips = [...new Set(mine.map((d) => d.zip))];
    const zipParts: string[][] = [];
    for (let i = 0; i < zips.length; i += ZIPS_PER_QUERY) zipParts.push(zips.slice(i, i + ZIPS_PER_QUERY));
    const [stopped, ...visitParts] = await Promise.all([
      allRows<{ value: string }>((a, b) => supabase.from('contact_suppressions').select('id, value').eq('kind', 'address').order('id').range(a, b)),
      // Every visit in the doors' ZIPs (a visit whose address was cleaned up has none, and drops out)
      ...zipParts.map((part) =>
        allRows<VisitRow>((a, b) =>
          supabase.from('sales_visits').select('id, street, unit, zip, outcome, recorded_at').in('zip', part).not('street', 'is', null).order('id').range(a, b)
        )
      ),
    ]);

    const latest = latestVisits(visitParts.flat(), texasDate);
    const doNotKnock = new Set(stopped.map((s) => s.value));
    const counted: CoverageDoor[] = mine.map((d) => {
      const last = latest.get(doorKeyOf(d));
      return {
        neighbourhood_id: d.neighbourhood_id,
        block: d.block,
        last: last ? { outcome: last.outcome, date: last.date } : null,
        // As on the walk list: the list goes by the looser address, and only the list decides
        dnk: doNotKnock.has(d.home_key),
      };
    });
    return NextResponse.json({ today, territory, territories, total: countCoverage(counted), areas: areaCoverage(areas.filter((a) => a.territory_id === territory), counted) });
  } catch (err: unknown) {
    return apiError('api/sales/coverage', err, 500);
  }
}
