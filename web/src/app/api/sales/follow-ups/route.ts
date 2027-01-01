import { activeStaffOnly } from '@/lib/staff-active';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { FOLLOW_UP_WINDOW_DAYS } from '@/lib/sales-prospects';
import { openFollowUps } from '@/lib/sales-contact';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * The team's follow-ups (docs/phase-2/screens.md, Sales Command Center "Follow-ups", AT-5,
 * AT-16). Sales managers and the owner.
 *
 * GET: open follow-ups due within the next 14 days (overdue included), across the team, with
 * the prospect and the associate. Anyone on the do-not-contact list, or without consent for the
 * channel, is left out, as on the phone. Also the associates a follow-up can be passed to.
 *
 * POST { action: 'reassign', follow_up_id, owner_id }: the prospect and all its open follow-ups
 * move to that associate (one owner per prospect, so it shows in their Prospects too).
 * Audit-logged.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-follow-ups' });
    if (guard.error) return guard.error;
    const today = texasDate();
    if (!isSalesDbConfigured()) return NextResponse.json({ today, followUps: [], associates: [], limited: false });

    const supabase = createAdminClient();
    const until = texasDayStartUtc(addDaysToDate(today, FOLLOW_UP_WINDOW_DAYS + 1));
    const [{ rows, limited }, associates] = await Promise.all([
      openFollowUps(supabase, { until }),
      supabase.from('customers').select('id, full_name, auth_id').eq('role', 'rep').order('full_name'),
    ]);
    if (associates.error) throw associates.error;
    const ownerIds = [...new Set(rows.map((f) => f.owner_id).filter((id): id is string => Boolean(id)))];
    const names = new Map((associates.data || []).map((a) => [a.id, a.full_name]));
    const missing = ownerIds.filter((id) => !names.has(id));
    if (missing.length) {
      const { data, error } = await supabase.from('customers').select('id, full_name').in('id', missing);
      if (error) throw error;
      for (const c of data || []) names.set(c.id, c.full_name);
    }
    return NextResponse.json({
      today,
      limited,
      // "Pass to" offers only staff who can still sign in
      associates: (await activeStaffOnly(supabase, associates.data || [])).map((a) => ({ id: a.id, name: a.full_name })),
      followUps: rows.map((f) => ({
        id: f.id,
        due_at: f.due_at,
        due_date: texasDate(f.due_at),
        channel: f.channel,
        owner_id: f.owner_id,
        owner_name: (f.owner_id && names.get(f.owner_id)) || 'No one',
        prospect: { id: f.prospect.id, full_name: f.prospect.full_name, stage: f.prospect.stage },
      })),
    });
  } catch (err: unknown) {
    return apiError('api/sales/follow-ups', err, 500);
  }
}

const ReassignSchema = z.object({ action: z.literal('reassign'), follow_up_id: z.string().uuid(), owner_id: z.string().uuid() });

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-follow-ups-post', max: 60 });
    if (guard.error) return guard.error;
    const parsed = ReassignSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Choose an associate.' }, { status: 400 });
    if (!isSalesDbConfigured()) return NextResponse.json({ ok: true, mock: true });
    const { follow_up_id, owner_id } = parsed.data;

    const supabase = createAdminClient();
    const [{ data: followUp, error }, { data: associate, error: aErr }] = await Promise.all([
      supabase.from('follow_ups').select('id, prospect_id, owner_id, status').eq('id', follow_up_id).maybeSingle(),
      supabase.from('customers').select('id, role, full_name').eq('id', owner_id).maybeSingle(),
    ]);
    if (error) throw error;
    if (aErr) throw aErr;
    if (!followUp || followUp.status !== 'open') return NextResponse.json({ error: 'This follow-up is already closed.' }, { status: 409 });
    if (!associate || associate.role !== 'rep') return NextResponse.json({ error: 'Choose an associate.' }, { status: 400 });

    const { data: prospect, error: pErr } = await supabase.from('prospects').select('id, owner_id').eq('id', followUp.prospect_id).maybeSingle();
    if (pErr) throw pErr;
    const from = prospect?.owner_id ?? followUp.owner_id;
    const now = new Date().toISOString();
    const [moveFollowUps, moveProspect] = await Promise.all([
      supabase.from('follow_ups').update({ owner_id }).eq('prospect_id', followUp.prospect_id).eq('status', 'open'),
      supabase.from('prospects').update({ owner_id, updated_at: now }).eq('id', followUp.prospect_id),
    ]);
    if (moveFollowUps.error) throw moveFollowUps.error;
    if (moveProspect.error) throw moveProspect.error;

    await recordAdminAction(supabase, {
      actor: guard.caller,
      action: 'sales.follow_up.reassign',
      targetType: 'prospect',
      targetId: followUp.prospect_id,
      details: { follow_up_id, from, to: owner_id },
      ip: getClientIp(request),
    });
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return apiError('api/sales/follow-ups', err, 500);
  }
}
