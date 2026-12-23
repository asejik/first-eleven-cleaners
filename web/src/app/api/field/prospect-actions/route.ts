import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { ProspectActionSchema } from '@/lib/sales-prospects';
import { ERASED_NOTE, SUBJECT_COLUMNS, lateDoNotContact, markDoNotContact, scheduleFollowUp } from '@/lib/sales-contact';
import { visitTime } from '@/lib/field-visits';
import { texasDate } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * What an associate does on one of their own prospects (docs/phase-2/screens.md "Prospects",
 * consent-and-privacy.md "Opting out", AT-5), sent by the weak-signal queue:
 *   - do_not_contact: a withdrawal on every channel, the phone, email and address on the
 *     do-not-contact list, every open follow-up closed (safe to repeat);
 *   - add_follow_up: a follow-up, once per client_id, by the same rules as New prospect.
 * Only on their own prospect (not merged away); anyone else's is refused without saying whose.
 * The one exception: "Do not contact" still counts on a prospect that was theirs until a manager
 * passed it on or merged it.
 */
export const dynamic = 'force-dynamic';

const DNC_DONE = 'Done: they won’t be contacted again, and the address shows “Do not knock”.';

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-prospect-actions', max: 60 });
    if (guard.error) return guard.error;
    const parsed = ProspectActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Check the day and how to follow up.' }, { status: 400 });
    const input = parsed.data;
    const me = guard.caller.id;
    if (input.owner_id && input.owner_id !== me) return NextResponse.json({ error: 'Signed in as someone else.' }, { status: 401 });
    if (!isSalesDbConfigured()) return NextResponse.json({ saved: true, mock: true });

    const supabase = createAdminClient();
    const read = async (id: string) => {
      const { data, error } = await supabase.from('prospects').select(`${SUBJECT_COLUMNS}, owner_id, merged_at, duplicate_of`).eq('id', id).maybeSingle();
      if (error) throw error;
      return data;
    };
    let subject = await read(input.prospect_id);
    // Two of their own merged since: the one that was kept
    if (subject?.merged_at && subject.duplicate_of && subject.owner_id === me) subject = await read(subject.duplicate_of);
    if (subject?.owner_id === me && subject.erased_at) return NextResponse.json({ error: ERASED_NOTE }, { status: 409 });
    if (!subject || subject.owner_id !== me || subject.merged_at) {
      // Passed on or merged while this waited on the phone: "Do not contact" is never lost
      if (input.action === 'do_not_contact') {
        const late = await lateDoNotContact(supabase, input.prospect_id, me, 'field_prospect');
        if (late === 'erased') return NextResponse.json({ error: ERASED_NOTE }, { status: 409 });
        if (late) return NextResponse.json({ saved: true, notice: DNC_DONE });
      }
      return NextResponse.json({ error: 'This prospect is no longer yours: it may have been passed to someone else.' }, { status: 409 });
    }

    if (input.action === 'do_not_contact') {
      await markDoNotContact(supabase, subject, { id: me, method: 'in_person', source: 'field_prospect' });
      return NextResponse.json({ saved: true, notice: DNC_DONE });
    }
    const note = await scheduleFollowUp(supabase, {
      clientId: input.client_id,
      prospectId: subject.id,
      ownerId: me,
      date: input.date,
      channel: input.channel,
      today: texasDate(visitTime(input.recorded_at)),
    });
    return NextResponse.json({ saved: true, notice: note ?? 'Follow-up set.' });
  } catch (err: unknown) {
    return apiError('api/field/prospect-actions', err, 500);
  }
}
