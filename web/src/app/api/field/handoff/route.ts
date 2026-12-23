import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { SUBJECT_COLUMNS, currentConsent, followUpBlock, suppressedIds } from '@/lib/sales-contact';
import { LEAD_LINK_DAYS, associateCode, buildLeadEmail, leadEmailAddress, leadPath } from '@/lib/sales-handoff';
import { checkRateLimitAsync } from '@/lib/rate-limiter';
import { recordAdminAction } from '@/lib/audit-log';
import { sendEmail } from '@/lib/resend';
import { addDaysToDate, texasDate } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * "Book with them" (docs/phase-2/screens.md, AT-7): the booking link for one of the associate's
 * own prospects, shown as a QR code; with `email: true`, also emailed to a prospect who agreed
 * to email (off until the postal address is set). A prospect just saved on the phone is named by
 * its client_id, since the phone doesn't know the server's id yet.
 */
export const dynamic = 'force-dynamic';

const Body = z
  .object({ prospect_id: z.string().uuid().optional(), client_id: z.string().uuid().optional(), email: z.boolean().optional() })
  .refine((b) => Boolean(b.prospect_id) !== Boolean(b.client_id));

const COLUMNS = `${SUBJECT_COLUMNS}, full_name, owner_id, merged_at, duplicate_of, customer_id` as const;
const NOT_FOUND = { error: 'This prospect isn’t in your list any more.' };
const ONE_DAY = 24 * 60 * 60 * 1000;

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-handoff', max: 60 });
    if (guard.error) return guard.error;
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Choose a prospect.' }, { status: 400 });
    const input = parsed.data;
    const validUntil = addDaysToDate(texasDate(), LEAD_LINK_DAYS);
    if (!isSalesDbConfigured()) {
      // Mock mode: nothing is saved, so the link names nobody
      return NextResponse.json({ path: leadPath(input.prospect_id ?? input.client_id!, '1D-W1-JM'), code: '1D-W1-JM', valid_until: validUntil, can_email: false, mock: true });
    }

    const supabase = createAdminClient();
    const me = guard.caller.id;
    const read = async (column: 'id' | 'client_id', value: string) => {
      const { data, error } = await supabase.from('prospects').select(COLUMNS).eq(column, value).maybeSingle();
      if (error) throw error;
      return data;
    };
    let p = input.prospect_id ? await read('id', input.prospect_id) : await read('client_id', input.client_id!);
    // Saved just now, but already in their list: the one that's kept
    if (p?.merged_at && p.owner_id === me && p.duplicate_of) p = await read('id', p.duplicate_of);
    if (!p || p.owner_id !== me || p.merged_at || p.erased_at) return NextResponse.json(NOT_FOUND, { status: 404 });

    if (p.stage === 'customer' || p.customer_id) {
      return NextResponse.json({ error: 'Already a First Eleven customer: they can book as usual.' }, { status: 409 });
    }
    const suppressed = (await suppressedIds(supabase, [p])).has(p.id);
    if (p.stage === 'do_not_contact' || suppressed) return NextResponse.json({ error: 'They asked not to be contacted, so there’s no link for them.' }, { status: 409 });

    const code = await associateCode(supabase, me);
    if (!code) return NextResponse.json({ error: 'No active code is linked to your login. Ask the office to link one.' }, { status: 409 });
    const path = leadPath(p.id, code);

    const postalAddress = leadEmailAddress();
    const consent = (await currentConsent(supabase, [p.id])).get(p.id);
    const canEmail = Boolean(postalAddress) && followUpBlock(p, 'email', consent, suppressed) === null;
    if (!input.email) return NextResponse.json({ path, code, valid_until: validUntil, can_email: canEmail });

    if (!canEmail || !p.email || !postalAddress) return NextResponse.json({ error: 'This link can’t be emailed to them.' }, { status: 409 });
    // Once a day per prospect; the short limit stops a double tap
    const [tap, sent] = await Promise.all([
      checkRateLimitAsync(`lead-email:${p.id}`, 1, 60 * 1000),
      supabase
        .from('admin_audit_logs')
        .select('id')
        .eq('action', 'lead_link_emailed')
        .eq('target_id', p.id)
        .gte('created_at', new Date(Date.now() - ONE_DAY).toISOString())
        .limit(1),
    ]);
    if (sent.error) throw sent.error;
    if ((sent.data || []).length > 0) return NextResponse.json({ error: 'The link was already emailed to them today.' }, { status: 409 });
    if (!tap.allowed) return NextResponse.json({ error: 'Wait a minute, then try again.' }, { status: 429 });
    const { data: associate } = await supabase.from('customers').select('full_name').eq('id', me).maybeSingle();
    const result = await sendEmail({ to: p.email, ...buildLeadEmail({ name: p.full_name, associate: associate?.full_name ?? null, path, postalAddress }) });
    if (!result.success) return NextResponse.json({ error: 'The email couldn’t be sent. Show them the QR code instead.' }, { status: 502 });
    await recordAdminAction(supabase, { actor: guard.caller, action: 'lead_link_emailed', targetType: 'prospect', targetId: p.id });
    return NextResponse.json({ emailed: true });
  } catch (err: unknown) {
    return apiError('api/field/handoff', err, 500);
  }
}
