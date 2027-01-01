import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { countVisits } from '@/lib/sales-visits';
import { openFollowUps } from '@/lib/sales-contact';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';
import { STARTER_BAG_ID, onHand } from '@/lib/sales-materials';
import { associateCode } from '@/lib/sales-handoff';
import { apiError } from '@/lib/api-errors';

/**
 * The associate's day (docs/phase-2/screens.md "Today", AT-1, AT-14): today's area, the
 * manager's note, the targets and progress, and how many follow-ups are due (overdue included). Only the signed-in associate's own rows are read;
 * nothing in the request chooses whose day it is.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-today' });
    if (guard.error) return guard.error;
    const date = texasDate();
    const empty = { doors: 0, prospects: 0, bookings: 0 };
    if (!isSalesDbConfigured()) return NextResponse.json({ date, assignment: null, progress: empty, outcomes: countVisits([]).byOutcome, followUpsDue: 0, my_code: '1D-W1-JM', materials: [{ id: STARTER_BAG_ID, name: 'Starter bag', on_hand: 0 }] });

    const supabase = createAdminClient();
    const me = guard.caller.id;
    const start = texasDayStartUtc(date);
    const end = texasDayStartUtc(addDaysToDate(date, 1));
    const [plans, visits, prospects, items, stock] = await Promise.all([
      supabase
        .from('sales_assignments')
        .select('id, territory_id, neighbourhood_id, rep_code, target_doors, target_prospects, target_bookings, notes, blocks')
        .eq('associate_id', me)
        .eq('assignment_date', date),
      supabase.from('sales_visits').select('outcome').eq('associate_id', me).gte('recorded_at', start).lt('recorded_at', end).limit(1000),
      supabase.from('prospects').select('id', { count: 'exact', head: true }).eq('owner_id', me).is('merged_at', null).gte('created_at', start).lt('created_at', end),
      supabase.from('sales_materials').select('id, name').eq('active', true).order('name'),
      supabase.from('material_stock').select('material_id, given, handed_out, returned').eq('associate_id', me),
    ]);
    for (const r of [plans, visits, prospects, items, stock]) if (r.error) throw r.error;
    const [due, myCode] = await Promise.all([openFollowUps(supabase, { ownerId: me, until: end, limit: 300 }), associateCode(supabase, me)]);

    const plan = (plans.data || [])[0] ?? null;
    let area: { territory: string | null; neighbourhood: string | null; neighbourhoodNotes: string | null } = { territory: null, neighbourhood: null, neighbourhoodNotes: null };
    if (plan) {
      const [{ data: territory }, { data: neighbourhood }] = await Promise.all([
        supabase.from('territories').select('name').eq('id', plan.territory_id).maybeSingle(),
        plan.neighbourhood_id
          ? supabase.from('neighbourhoods').select('name, notes').eq('id', plan.neighbourhood_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      area = { territory: territory?.name ?? plan.territory_id, neighbourhood: neighbourhood?.name ?? null, neighbourhoodNotes: neighbourhood?.notes ?? null };
    }
    const counts = countVisits(visits.data || []);

    return NextResponse.json({
      date,
      assignment: plan
        ? {
            territory_id: plan.territory_id,
            territory: area.territory,
            neighbourhood: area.neighbourhood,
            blocks: plan.blocks ?? [],
            area_notes: area.neighbourhoodNotes,
            rep_code: plan.rep_code,
            notes: plan.notes,
            targets: { doors: plan.target_doors, prospects: plan.target_prospects, bookings: plan.target_bookings },
          }
        : null,
      progress: { doors: counts.doors, prospects: prospects.count ?? 0, bookings: counts.byOutcome.booked },
      outcomes: counts.byOutcome,
      followUpsDue: due.rows.length,
      // For their own QR code, shown with or without signal
      my_code: myCode,
      materials: (items.data || []).map((m) => {
        const held = (stock.data || []).find((s) => s.material_id === m.id);
        return { id: m.id, name: m.name, on_hand: held ? onHand(held) : 0 };
      }),
    });
  } catch (err: unknown) {
    return apiError('api/field/today', err, 500);
  }
}
