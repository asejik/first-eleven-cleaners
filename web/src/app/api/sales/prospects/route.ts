import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { PROSPECT_STAGES } from '@/lib/sales-prospects';
import { apiError } from '@/lib/api-errors';

/**
 * The team's prospects for the Sales Command Center (docs/phase-2/screens.md "Prospects", AT-3,
 * AT-4): the newest first, with a search and a stage filter, the consent on each channel (the
 * newest record), the owning associate, the next open follow-up, and a flag on duplicates of
 * another associate's prospect. Rows merged into an associate's own prospect are left out.
 * Sales managers and the owner. Merge and CSV come with the rest of the Command Center.
 */
export const dynamic = 'force-dynamic';

const LIMIT = 500;
const STAGE_KEYS = new Set<string>(PROSPECT_STAGES.map((s) => s.key));

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'prospects' });
    if (guard.error) return guard.error;
    const params = new URL(request.url).searchParams;
    const stage = params.get('stage') || '';
    const q = (params.get('q') || '').trim().toLowerCase().slice(0, 100);
    if (!isSalesDbConfigured()) return NextResponse.json({ prospects: [], limited: false });

    const supabase = createAdminClient();
    let query = supabase
      .from('prospects')
      .select('id, full_name, phone, email, street, unit, zip, territory_id, stage, interest, source, owner_id, rep_code, customer_id, duplicate_of, is_test, created_at')
      .is('merged_at', null)
      .order('created_at', { ascending: false })
      .limit(LIMIT);
    if (STAGE_KEYS.has(stage)) query = query.eq('stage', stage);
    const { data: found, error } = await query;
    if (error) throw error;
    const digits = q.replace(/\D/g, '');
    const rows = (found || []).filter(
      (p) =>
        !q ||
        p.full_name.toLowerCase().includes(q) ||
        (p.email ?? '').includes(q) ||
        (p.street ?? '').toLowerCase().includes(q) ||
        (digits.length >= 3 && (p.phone ?? '').replace(/\D/g, '').includes(digits))
    );
    const ids = rows.map((p) => p.id);
    const owners = [...new Set(rows.map((p) => p.owner_id).filter((id): id is string => Boolean(id)))];

    const [consent, followUps, people] = await Promise.all([
      ids.length
        ? supabase.from('consent_records').select('prospect_id, channel, granted, wording_version, created_at').in('prospect_id', ids).order('created_at', { ascending: false }).limit(5000)
        : Promise.resolve({ data: [], error: null }),
      ids.length
        ? supabase.from('follow_ups').select('prospect_id, due_at, channel').in('prospect_id', ids).eq('status', 'open').order('due_at', { ascending: true }).limit(5000)
        : Promise.resolve({ data: [], error: null }),
      owners.length ? supabase.from('customers').select('id, full_name').in('id', owners) : Promise.resolve({ data: [], error: null }),
    ]);
    for (const r of [consent, followUps, people]) if (r.error) throw r.error;

    // The newest record per prospect and channel is the current consent
    const latest = new Map<string, { granted: boolean; version: string; at: string }>();
    for (const c of consent.data || []) {
      const k = `${c.prospect_id}|${c.channel}`;
      if (!latest.has(k)) latest.set(k, { granted: c.granted, version: c.wording_version, at: c.created_at });
    }
    const next = new Map<string, { due_at: string; channel: string }>();
    for (const f of followUps.data || []) if (!next.has(f.prospect_id)) next.set(f.prospect_id, { due_at: f.due_at, channel: f.channel });
    const names = new Map((people.data || []).map((p) => [p.id, p.full_name]));

    return NextResponse.json({
      limited: (found || []).length === LIMIT,
      prospects: rows.map((p) => ({
        ...p,
        owner_name: p.owner_id ? names.get(p.owner_id) ?? 'Unknown' : '—',
        duplicate: Boolean(p.duplicate_of),
        consent: { phone: latest.get(`${p.id}|phone`) ?? null, email: latest.get(`${p.id}|email`) ?? null },
        next_follow_up: next.get(p.id) ?? null,
      })),
    });
  } catch (err: unknown) {
    return apiError('api/sales/prospects', err, 500);
  }
}
