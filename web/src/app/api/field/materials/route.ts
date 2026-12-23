import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { HandOutSchema } from '@/lib/sales-materials';
import { saveHandOut } from '@/lib/material-store';
import { getSalesSwitch } from '@/lib/sales-switch';
import { visitTime } from '@/lib/field-visits';
import { homeKey } from '@/lib/home-key';
import { apiError } from '@/lib/api-errors';

/**
 * Hand out a starter bag or a printed piece (docs/phase-2/screens.md "Starter bag", AT-6), sent
 * by the weak-signal queue and counted once per client_id. It goes to one of the associate's own
 * prospects or to an address. It has already happened when it arrives, so it's recorded even
 * when it takes the stock below zero (the manager sees "Count is off") or the item has since been
 * switched off. A hand-out to a prospect keeps no copy of their address.
 */
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-materials', max: 60 });
    if (guard.error) return guard.error;
    const parsed = HandOutSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Choose the item, how many, and who it’s for.' }, { status: 400 });
    const input = parsed.data;
    const me = guard.caller.id;
    // Queued under another login on this phone: it waits there for its own associate
    if (input.owner_id && input.owner_id !== me) return NextResponse.json({ error: 'Signed in as someone else.' }, { status: 401 });
    if (!isSalesDbConfigured()) return NextResponse.json({ saved: true, mock: true });

    const supabase = createAdminClient();
    const [existing, material, settings] = await Promise.all([
      supabase.from('material_issues').select('associate_id').eq('client_id', input.client_id).maybeSingle(),
      supabase.from('sales_materials').select('id').eq('id', input.material_id).maybeSingle(),
      getSalesSwitch(supabase),
    ]);
    if (existing.error) throw existing.error;
    if (material.error) throw material.error;
    // Another associate's client_id: refused, without saying whose it is
    const refused = () => NextResponse.json({ error: 'This hand-out couldn’t be saved.' }, { status: 409 });
    if (existing.data) return existing.data.associate_id === me ? NextResponse.json({ saved: true, already: true }) : refused();
    if (!material.data) return NextResponse.json({ error: 'That item isn’t on the list any more.' }, { status: 400 });

    const base = {
      client_id: input.client_id,
      material_id: input.material_id,
      quantity: input.quantity,
      associate_id: me,
      created_by: me,
      is_test: settings.mode === 'field_test',
      recorded_at: visitTime(input.recorded_at),
    };
    let result: Awaited<ReturnType<typeof saveHandOut>>;
    if (input.prospect_id) {
      const read = async (id: string) => {
        const { data, error } = await supabase.from('prospects').select('id, owner_id, merged_at, duplicate_of, territory_id').eq('id', id).maybeSingle();
        if (error) throw error;
        return data;
      };
      let prospect = await read(input.prospect_id);
      // Two of their own merged since: the one that was kept
      if (prospect?.merged_at && prospect.duplicate_of && prospect.owner_id === me) prospect = await read(prospect.duplicate_of);
      if (!prospect || prospect.owner_id !== me || prospect.merged_at) {
        return NextResponse.json({ error: 'This prospect is no longer yours. Record the hand-out with the address instead.' }, { status: 409 });
      }
      result = await saveHandOut(supabase, { ...base, prospect_id: prospect.id, territory_id: prospect.territory_id });
    } else {
      const address = { street: input.street ?? null, unit: input.unit || null, zip: input.zip ?? null };
      const { data: zipRow, error } = await supabase.from('territory_zips').select('territory_id').eq('zip', input.zip ?? '').maybeSingle();
      if (error) throw error;
      result = await saveHandOut(supabase, { ...base, ...address, home_key: homeKey(address), territory_id: zipRow?.territory_id ?? null });
    }
    return result === 'taken' ? refused() : NextResponse.json({ saved: true, already: result === 'already' });
  } catch (err: unknown) {
    return apiError('api/field/materials', err, 500);
  }
}
