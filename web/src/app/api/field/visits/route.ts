import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { VisitSchema, isUsableHomeKey, visitTime, type VisitInput } from '@/lib/field-visits';
import { saveHandOut } from '@/lib/material-store';
import { STARTER_BAG_ID } from '@/lib/sales-materials';
import { getSalesSwitch } from '@/lib/sales-switch';
import { homeKeyOf } from '@/lib/walk-list';
import { texasDate } from '@/lib/texas-time';
import { checkDoors } from '@/lib/door-lists';
import { apiError } from '@/lib/api-errors';

/**
 * Record a door visit (docs/phase-2/screens.md "Record a visit", AT-2, AT-5, AT-9). Sent by the
 * field app's weak-signal queue: the same client_id sent twice is saved once, and the answer
 * says "already saved" so the phone drops it. The visit is tied to the associate's assignment
 * for that Dallas day. "Do not knock again" puts the address on the do-not-contact list.
 * With "Handed out a starter bag" ticked, the bag comes off the associate's stock (AT-6); it
 * shares the visit's client_id, so a re-send adds a bag the first try missed and never a second.
 */
export const dynamic = 'force-dynamic';

type Admin = ReturnType<typeof createAdminClient>;

type SavedVisit = { id: string; associate_id: string; territory_id: string | null; is_test: boolean; recorded_at: string };
const SAVED_COLUMNS = 'id, associate_id, territory_id, is_test, recorded_at';

/** The bag ticked on the visit. Its address is the visit's, so none is copied. */
async function saveBag(supabase: Admin, input: VisitInput, visit: SavedVisit) {
  if (!input.starter_bag) return;
  await saveHandOut(supabase, {
    client_id: input.client_id,
    material_id: STARTER_BAG_ID,
    quantity: 1,
    associate_id: visit.associate_id,
    created_by: visit.associate_id,
    visit_id: visit.id,
    territory_id: visit.territory_id,
    is_test: visit.is_test,
    recorded_at: visit.recorded_at,
  });
}

/**
 * A door added at the door joins the area's list, by the same rules as a loaded list
 * (lib/door-lists.ts). One that's already there is left as it is; one the rules refuse (a ZIP
 * outside the area, say) is not added, and the visit is still saved.
 */
async function addDoor(supabase: Admin, input: VisitInput, territoryId: string | null, me: string) {
  const { data: area, error } = await supabase.from('neighbourhoods').select('id, name, zips, active, territory_id').eq('id', input.door!.neighbourhood_id).maybeSingle();
  if (error) throw error;
  if (!area || area.territory_id !== territoryId) return;
  const row = { line: 1, street: input.street, unit: input.unit ?? '', zip: input.zip, area: area.name, block: input.door!.block === null ? '' : String(input.door!.block), kind: '', business_name: '' };
  const [door] = checkDoors([row], area.territory_id, new Set([input.zip]), [area]).ready;
  if (!door) return;
  const { error: saveErr } = await supabase.from('doors').upsert(
    { territory_id: area.territory_id, neighbourhood_id: area.id, block: door.block, street: door.street, unit: door.unit, zip: door.zip, door_key: door.door_key, home_key: door.home_key, kind: door.kind, created_by: me },
    { onConflict: 'door_key', ignoreDuplicates: true }
  );
  if (saveErr) throw saveErr;
}

async function alreadySaved(supabase: Admin, input: VisitInput, associateId: string) {
  const { data, error } = await supabase.from('sales_visits').select(SAVED_COLUMNS).eq('client_id', input.client_id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  // Another associate's client_id: refused, without saying whose it is
  if (data.associate_id !== associateId) return NextResponse.json({ error: 'This visit couldn’t be saved.' }, { status: 409 });
  await saveBag(supabase, input, data);
  return NextResponse.json({ saved: true, already: true, id: data.id });
}

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-visits', max: 90 });
    if (guard.error) return guard.error;
    const parsed = VisitSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Check the address, ZIP and outcome.' }, { status: 400 });
    const visit = parsed.data;
    const key = homeKeyOf(visit);
    if (!isUsableHomeKey(key)) return NextResponse.json({ error: 'Add the house number and street.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ saved: true, mock: true });

    const supabase = createAdminClient();
    const me = guard.caller.id;
    // Queued under another login on this phone: it waits there for its own associate
    if (visit.owner_id && visit.owner_id !== me) return NextResponse.json({ error: 'Signed in as someone else.' }, { status: 401 });
    const repeat = await alreadySaved(supabase, visit, me);
    if (repeat) return repeat;

    const recordedAt = visitTime(visit.recorded_at);
    const [{ data: zipRow }, { data: plans, error: planErr }, settings] = await Promise.all([
      supabase.from('territory_zips').select('territory_id').eq('zip', visit.zip).maybeSingle(),
      supabase.from('sales_assignments').select('id, territory_id, neighbourhood_id').eq('associate_id', me).eq('assignment_date', texasDate(recordedAt)),
      getSalesSwitch(supabase),
    ]);
    if (planErr) throw planErr;
    const territoryId = zipRow?.territory_id ?? null;
    const plan = (plans || []).find((p) => p.territory_id === territoryId) ?? (plans || [])[0] ?? null;

    // The address goes on the do-not-contact list before the visit is saved, so a failure between
    // the two is mended by the phone's re-send (a re-send of a saved visit stops at "already saved")
    if (visit.outcome === 'do_not_knock') {
      const { error: supErr } = await supabase
        .from('contact_suppressions')
        .insert({ kind: 'address', value: key, reason: 'do_not_knock', source: 'field_visit', created_by: me });
      if (supErr && supErr.code !== '23505') throw supErr;
    }

    // "Add a door" on the walk list, before the visit for the same reason
    if (visit.door && (plans || []).some((p) => p.neighbourhood_id === visit.door!.neighbourhood_id)) await addDoor(supabase, visit, territoryId, me);

    const { data: saved, error } = await supabase
      .from('sales_visits')
      .insert({
        client_id: visit.client_id,
        associate_id: me,
        assignment_id: plan?.id ?? null,
        street: visit.street,
        unit: visit.unit || null,
        zip: visit.zip,
        home_key: key,
        territory_id: territoryId,
        outcome: visit.outcome,
        notes: visit.notes || null,
        is_test: settings.mode === 'field_test',
        recorded_at: recordedAt,
      })
      .select(SAVED_COLUMNS)
      .single();
    if (error) {
      // Two copies arrived at once: the other one was saved
      if (error.code === '23505') return (await alreadySaved(supabase, visit, me)) ?? NextResponse.json({ saved: true, already: true });
      throw error;
    }

    await saveBag(supabase, visit, saved);
    return NextResponse.json({ saved: true, id: saved.id });
  } catch (err: unknown) {
    return apiError('api/field/visits', err, 500);
  }
}
