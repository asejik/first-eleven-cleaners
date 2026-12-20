import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { VisitSchema, isUsableHomeKey, visitTime } from '@/lib/field-visits';
import { getSalesSwitch } from '@/lib/sales-switch';
import { homeKey } from '@/lib/home-key';
import { texasDate } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * Record a door visit (docs/phase-2/screens.md "Record a visit", AT-2, AT-5, AT-9). Sent by the
 * field app's weak-signal queue: the same client_id sent twice is saved once, and the answer
 * says "already saved" so the phone drops it. The visit is tied to the associate's assignment
 * for that Dallas day. "Do not knock again" puts the address on the do-not-contact list.
 */
export const dynamic = 'force-dynamic';

type Admin = ReturnType<typeof createAdminClient>;

async function alreadySaved(supabase: Admin, clientId: string, associateId: string) {
  const { data, error } = await supabase.from('sales_visits').select('id, associate_id').eq('client_id', clientId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  // Another associate's client_id: refused, without saying whose it is
  if (data.associate_id !== associateId) return NextResponse.json({ error: 'This visit couldn’t be saved.' }, { status: 409 });
  return NextResponse.json({ saved: true, already: true, id: data.id });
}

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-visits', max: 90 });
    if (guard.error) return guard.error;
    const parsed = VisitSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Check the address, ZIP and outcome.' }, { status: 400 });
    const visit = parsed.data;
    const key = homeKey(visit);
    if (!isUsableHomeKey(key)) return NextResponse.json({ error: 'Add the house number and street.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ saved: true, mock: true });

    const supabase = createAdminClient();
    const me = guard.caller.id;
    // Queued under another login on this phone: it waits there for its own associate
    if (visit.owner_id && visit.owner_id !== me) return NextResponse.json({ error: 'Signed in as someone else.' }, { status: 401 });
    const repeat = await alreadySaved(supabase, visit.client_id, me);
    if (repeat) return repeat;

    const recordedAt = visitTime(visit.recorded_at);
    const [{ data: zipRow }, { data: plans, error: planErr }, settings] = await Promise.all([
      supabase.from('territory_zips').select('territory_id').eq('zip', visit.zip).maybeSingle(),
      supabase.from('sales_assignments').select('id, territory_id').eq('associate_id', me).eq('assignment_date', texasDate(recordedAt)),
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
      .select('id')
      .single();
    if (error) {
      // Two copies arrived at once: the other one was saved
      if (error.code === '23505') return (await alreadySaved(supabase, visit.client_id, me)) ?? NextResponse.json({ saved: true, already: true });
      throw error;
    }

    return NextResponse.json({ saved: true, id: saved.id });
  } catch (err: unknown) {
    return apiError('api/field/visits', err, 500);
  }
}
