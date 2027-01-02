import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { normalizeRepCode, parseRepCode } from '@/lib/reps';
import { recordAdminAction } from '@/lib/audit-log';
import { getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';
import { reportError } from '@/lib/error-reporting';
import { chargebackOwed, personOf } from '@/lib/rep-payouts';

/**
 * Field reps (client 2026-10-14): the owner's list of rep codes, TERRITORY-WAVE-REP (e.g.
 * 1D-W1-JM), each a field rep or a driver (referral cards). GET lists them with how many
 * customers carry each code; POST adds a rep, switches one off (or back on), or sets its type. A code is never deleted, so past signups keep it. Admin only.
 */
export const dynamic = 'force-dynamic';

const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

const ActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), code: z.string().max(40), rep_name: z.string().trim().min(2).max(120), kind: z.enum(['field', 'driver']).default('field') }),
  z.object({ action: z.literal('set_active'), code: z.string().max(40), active: z.boolean() }),
  // Field rep or driver (referral cards): paid at different rates (client 2026-10-14)
  z.object({ action: z.literal('set_kind'), code: z.string().max(40), kind: z.enum(['field', 'driver']) }),
  // Which staff login sees this code on /rep; an empty email unlinks it (client 2026-12-01)
  z.object({ action: z.literal('set_login'), code: z.string().max(40), email: z.union([z.string().trim().email('Enter the login email'), z.literal('')]) }),
]);

export async function GET(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    if (!isSupabaseConfigured()) return NextResponse.json({ reps: [] });
    const supabase = createAdminClient();
    const [{ data: reps }, { data: stamped }] = await Promise.all([
      supabase.from('reps').select('code, territory_id, rep_name, kind, active, created_at, deactivated_at, login:customers!login_customer_id(email)').order('code'),
      supabase.from('customers').select('rep_code').not('rep_code', 'is', null).limit(20000),
    ]);
    const counts = new Map<string, number>();
    for (const row of stamped || []) if (row.rep_code) counts.set(row.rep_code, (counts.get(row.rep_code) || 0) + 1);
    return NextResponse.json({
      reps: (reps || []).map(({ login, ...r }) => ({ ...r, login_email: login?.email ?? null, customers: counts.get(r.code) || 0 })),
    });
  } catch (err: unknown) {
    return apiError('api/mission-control/reps', err, 500);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await verifyApiAuth(['admin'], request);
    if (auth.errorResponse) return auth.errorResponse;
    const parsed = ActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Please check the details.' }, { status: 400 });
    if (!isSupabaseConfigured()) return NextResponse.json({ error: 'Needs the database connected.' }, { status: 503 });
    const supabase = createAdminClient();
    const body = parsed.data;
    const code = normalizeRepCode(body.code);

    if (body.action === 'add') {
      const parts = parseRepCode(code);
      if (!parts) {
        return NextResponse.json({ error: 'Use the TERRITORY-WAVE-REP format, for example 1D-W1-JM.' }, { status: 400 });
      }
      const { data: territory } = await supabase.from('territories').select('id').eq('id', parts.territory).maybeSingle();
      if (!territory) {
        return NextResponse.json({ error: `${parts.territory} isn't one of your territories. Check the code, or add the territory first.` }, { status: 400 });
      }
      const { error } = await supabase.from('reps').insert({ code, territory_id: parts.territory, rep_name: body.rep_name, kind: body.kind, created_by: auth.customer?.email || 'admin' });
      if (error) {
        return NextResponse.json({ error: error.code === '23505' ? `${code} is already on the list.` : 'The rep was not saved.' }, { status: 409 });
      }
      await recordAdminAction(supabase, {
        actor: auth.customer,
        action: 'rep.add',
        targetType: 'rep',
        targetId: code,
        details: { rep_name: body.rep_name, kind: body.kind },
        ip: getClientIp(request),
      });
      return NextResponse.json({ success: true, code });
    }

    if (body.action === 'set_login') {
      let loginId: string | null = null;
      if (body.email) {
        const { data: login } = await supabase.from('customers').select('id, role').eq('email', body.email.toLowerCase()).maybeSingle();
        if (!login || (login.role !== 'rep' && login.role !== 'driver')) {
          return NextResponse.json({ error: 'Add that person under Staff as a Field Rep (or Driver) first.' }, { status: 400 });
        }
        loginId = login.id;
      }
      const { data: linked } = await supabase.from('reps').update({ login_customer_id: loginId, login_linked_at: loginId ? new Date().toISOString() : null }).eq('code', code).select('code');
      if (!linked || linked.length === 0) return NextResponse.json({ error: 'No rep has that code.' }, { status: 404 });
      await recordAdminAction(supabase, {
        actor: auth.customer,
        action: 'rep.set_login',
        targetType: 'rep',
        targetId: code,
        details: { login_customer_id: loginId },
        ip: getClientIp(request),
      });
      return NextResponse.json({ success: true });
    }

    const { data: changed } = await supabase
      .from('reps')
      .update(body.action === 'set_kind' ? { kind: body.kind } : { active: body.active, deactivated_at: body.active ? null : new Date().toISOString() })
      .eq('code', code)
      .select('code');
    if (!changed || changed.length === 0) return NextResponse.json({ error: 'No rep has that code.' }, { status: 404 });
    // A rep switched off with chargebacks not yet recovered (client 2026-12-19): flag it to the owner
    let owed = 0;
    // Chargebacks follow the person (client 2026-12-20): with another code still active, it keeps recovering
    const stillActive = body.action === 'set_active' && !body.active ? await personOf(supabase, code).then((p) => p.anyActive, () => false) : false;
    if (body.action === 'set_active' && !body.active && !stillActive) {
      owed = await chargebackOwed(supabase, code).catch((err) => {
        reportError('api/mission-control/reps', err, { alert: true, details: `${code} switched off: chargebacks still owed could not be checked` });
        return 0;
      });
      if (owed > 0) {
        reportError(`rep-payouts/left/${code}`, `${code} was switched off with $${owed.toFixed(2)} of refunds and chargebacks not recovered from their commissions. Write it off, or switch the code back on to keep recovering it.`, { alert: true });
      }
    }
    await recordAdminAction(supabase, {
      actor: auth.customer,
      action: body.action === 'set_kind' ? 'rep.kind' : body.active ? 'rep.activate' : 'rep.deactivate',
      targetType: 'rep',
      targetId: code,
      details: body.action === 'set_kind' ? { kind: body.kind } : owed > 0 ? { chargebacks_not_recovered: owed } : {},
      ip: getClientIp(request),
    });
    return NextResponse.json({ success: true, ...(owed > 0 ? { chargebacksOwed: owed } : {}) });
  } catch (err: unknown) {
    return apiError('api/mission-control/reps', err, 500);
  }
}
