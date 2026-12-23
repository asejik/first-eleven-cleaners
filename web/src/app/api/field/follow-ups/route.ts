import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { FOLLOW_UP_WINDOW_DAYS, FollowUpOutcomeSchema } from '@/lib/sales-prospects';
import { ERASED_NOTE, SUBJECT_COLUMNS, lateDoNotContact, markDoNotContact, openFollowUps, scheduleFollowUp } from '@/lib/sales-contact';
import { visitTime } from '@/lib/field-visits';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * The associate's follow-ups (docs/phase-2/screens.md "Follow-ups", AT-1, AT-5).
 *
 * GET: their own open follow-ups due within the next 14 days (overdue included), each with the
 * prospect's name, number, email and address for tap-to-call, email or a return visit. Anyone on
 * the do-not-contact list, or whose consent for that channel has gone, is never listed.
 *
 * POST (the weak-signal queue): the outcome of one of their own follow-ups, saved once per
 * client_id. Reached moves a New prospect to Contacted; Booked and Not interested set the stage
 * and close the prospect's other follow-ups; No answer schedules the next try first, then closes this
 * one; Do not contact withdraws consent, adds the do-not-contact entries and closes them all.
 * Another associate's follow-up (reassigned by the manager since) is refused, without saying whose.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-follow-ups' });
    if (guard.error) return guard.error;
    const today = texasDate();
    if (!isSalesDbConfigured()) return NextResponse.json({ today, followUps: [] });

    const until = texasDayStartUtc(addDaysToDate(today, FOLLOW_UP_WINDOW_DAYS + 1));
    const { rows } = await openFollowUps(createAdminClient(), { ownerId: guard.caller.id, until, limit: 300 });
    return NextResponse.json({
      today,
      followUps: rows.map((f) => ({
        id: f.id,
        due_at: f.due_at,
        due_date: texasDate(f.due_at),
        channel: f.channel,
        prospect: {
          id: f.prospect.id,
          full_name: f.prospect.full_name,
          stage: f.prospect.stage,
          interest: f.prospect.interest,
          // Only what this channel needs
          phone: f.channel === 'phone' ? f.prospect.phone : null,
          email: f.channel === 'email' ? f.prospect.email : null,
          address: f.channel === 'visit' ? [f.prospect.street, f.prospect.unit, f.prospect.zip].filter(Boolean).join(', ') : null,
        },
      })),
    });
  } catch (err: unknown) {
    return apiError('api/field/follow-ups', err, 500);
  }
}

type Admin = ReturnType<typeof createAdminClient>;
type Subject = { id: string; stage: string };

/**
 * What an outcome does to the prospect, safe to repeat: Booked and Not interested set the stage
 * and close its other open follow-ups; Reached moves New to Contacted, and Follow-up back to
 * Contacted when nothing else is planned. A customer or a do-not-contact prospect keeps its stage.
 */
async function applyOutcome(supabase: Admin, subject: Subject, outcome: string, followUpId: string) {
  if (subject.stage === 'customer' || subject.stage === 'do_not_contact') return;
  const setStage = async (stage: string) => {
    const { error } = await supabase.from('prospects').update({ stage, updated_at: new Date().toISOString() }).eq('id', subject.id);
    if (error) throw error;
  };
  if (outcome === 'booked' || outcome === 'not_interested') {
    const { error } = await supabase
      .from('follow_ups')
      .update({ status: 'cancelled', outcome, completed_at: new Date().toISOString() })
      .eq('prospect_id', subject.id)
      .eq('status', 'open')
      .neq('id', followUpId);
    if (error) throw error;
    await setStage(outcome);
    return;
  }
  if (outcome !== 'reached') return;
  if (subject.stage === 'new') return setStage('contacted');
  if (subject.stage === 'follow_up') {
    const { count, error } = await supabase.from('follow_ups').select('id', { count: 'exact', head: true }).eq('prospect_id', subject.id).eq('status', 'open').neq('id', followUpId);
    if (error) throw error;
    if (!count) await setStage('contacted');
  }
}

const NOT_YOURS = 'This follow-up is no longer yours: it may have been passed to someone else.';

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-follow-ups-post', max: 60 });
    if (guard.error) return guard.error;
    const parsed = FollowUpOutcomeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Choose what happened, and a day to try again after no answer.' }, { status: 400 });
    const input = parsed.data;
    const me = guard.caller.id;
    if (input.owner_id && input.owner_id !== me) return NextResponse.json({ error: 'Signed in as someone else.' }, { status: 401 });
    if (!isSalesDbConfigured()) return NextResponse.json({ saved: true, mock: true });

    const supabase = createAdminClient();
    const { data: followUp, error } = await supabase.from('follow_ups').select('id, prospect_id, owner_id, status, channel').eq('id', input.follow_up_id).maybeSingle();
    if (error) throw error;
    if (!followUp || followUp.owner_id !== me) {
      // Passed on or merged while this waited on the phone: "Do not contact" is never lost
      if (followUp && input.outcome === 'do_not_contact') {
        const late = await lateDoNotContact(supabase, followUp.prospect_id, me, 'field_follow_up');
        if (late === 'erased') return NextResponse.json({ error: ERASED_NOTE }, { status: 409 });
        if (late) return NextResponse.json({ saved: true, notice: 'Done: they won’t be contacted again, and the address shows “Do not knock”.' });
      }
      return NextResponse.json({ error: NOT_YOURS }, { status: 409 });
    }

    const { data: subject, error: pErr } = await supabase.from('prospects').select(SUBJECT_COLUMNS).eq('id', followUp.prospect_id).maybeSingle();
    if (pErr) throw pErr;
    if (!subject) return NextResponse.json({ error: NOT_YOURS }, { status: 409 });
    if (subject.erased_at) return NextResponse.json({ error: ERASED_NOTE }, { status: 409 });

    // Already closed: the first send got through (a re-send after a lost reply), or another outcome
    // closed it (Not interested on the same prospect). What this outcome does to the prospect is
    // applied again (safe to repeat), so a first try that stopped half way is finished; a booking
    // counts even if the follow-up was closed some other way.
    if (followUp.status !== 'open') {
      if (input.outcome === 'do_not_contact') await markDoNotContact(supabase, subject, { id: me, method: 'in_person', source: 'field_follow_up' });
      else if (followUp.status === 'done' || input.outcome === 'booked') await applyOutcome(supabase, subject, input.outcome, followUp.id);
      return NextResponse.json({ saved: true, already: true });
    }

    const today = texasDate(visitTime(input.recorded_at));
    let notice: string | null = null;
    if (input.outcome === 'no_answer') {
      // The next try first, so a failure here leaves this one open for the re-send
      notice = await scheduleFollowUp(supabase, {
        clientId: input.client_id,
        prospectId: subject.id,
        ownerId: me,
        date: input.next_date!,
        channel: followUp.channel as 'phone' | 'email' | 'visit',
        today,
      });
    }
    if (input.outcome === 'do_not_contact') {
      await markDoNotContact(supabase, subject, { id: me, method: 'in_person', source: 'field_follow_up' });
      return NextResponse.json({ saved: true, notice: 'Done: they won’t be contacted again, and the address shows “Do not knock”.' });
    }

    // The prospect first (safe to repeat), then this follow-up: a failure in between is mended by the re-send
    await applyOutcome(supabase, subject, input.outcome, followUp.id);
    const { error: closeErr } = await supabase
      .from('follow_ups')
      .update({ status: 'done', outcome: input.note ? `${input.outcome}: ${input.note}` : input.outcome, completed_at: new Date().toISOString() })
      .eq('id', followUp.id)
      .eq('status', 'open');
    if (closeErr) throw closeErr;

    return NextResponse.json({ saved: true, ...(notice ? { notice } : {}) });
  } catch (err: unknown) {
    return apiError('api/field/follow-ups', err, 500);
  }
}
