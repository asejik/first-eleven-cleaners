import type { createAdminClient } from '@/lib/supabase/admin';
import { recordAdminAction } from '@/lib/audit-log';
import type { SalesCaller } from '@/lib/sales-api';
import { withDetails } from '@/lib/sales-prospect-list';
import { suppressedIds } from '@/lib/sales-contact';
import { CONSENT_VERSION } from '@/lib/sales-prospects';

/**
 * Merging duplicate prospects (docs/phase-2/data-model.md, AT-4, AT-16). Server only. The merge
 * itself is merge_prospects() in the database (20261223_merge_prospects.sql), one transaction;
 * its rules are written there. Here: what the manager sees before deciding, the words for a
 * refusal, and clearing a flag.
 */
type Admin = ReturnType<typeof createAdminClient>;
type By = { actor: SalesCaller; ip?: string | null };

const REFUSED: Record<string, string> = {
  two_customers: 'These are two different customers, so they can’t be merged.',
  test_and_real: 'One of these is a field-test record, so they can’t be merged.',
  already_merged: 'One of these has already been merged.',
  not_flagged: 'These two are no longer flagged as duplicates.',
  not_found: 'One of these records no longer exists.',
};

const COLUMNS =
  'id, full_name, phone, email, street, unit, zip, home_key, territory_id, stage, interest, source, owner_id, rep_code, customer_id, duplicate_of, is_test, created_at' as const;

/** The flagged prospect and the one it matches, the first registered first; null when the flag is settled. */
export async function duplicatePair(supabase: Admin, id: string) {
  const { data: flagged, error } = await supabase.from('prospects').select(COLUMNS).eq('id', id).is('merged_at', null).maybeSingle();
  if (error) throw error;
  if (!flagged?.duplicate_of) return null;
  const { data: other, error: otherErr } = await supabase.from('prospects').select(COLUMNS).eq('id', flagged.duplicate_of).is('merged_at', null).maybeSingle();
  if (otherErr) throw otherErr;
  if (!other) return null;

  const rows = [flagged, other].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const count = async (table: 'sales_visits' | 'material_issues' | 'follow_ups' | 'orders', prospectId: string) => {
    const { count: n, error: countErr } = await supabase.from(table).select('id', { count: 'exact', head: true }).eq('prospect_id', prospectId);
    if (countErr) throw countErr;
    return n ?? 0;
  };
  const [details, blocked, counts] = await Promise.all([
    withDetails(supabase, rows),
    suppressedIds(supabase, rows),
    Promise.all(
      rows.map(async (p) => {
        const [visits, handOuts, followUps, bookings] = await Promise.all([
          count('sales_visits', p.id),
          count('material_issues', p.id),
          count('follow_ups', p.id),
          count('orders', p.id),
        ]);
        return { visits, hand_outs: handOuts, follow_ups: followUps, bookings };
      })
    ),
  ]);
  const same = (a: string | null, b: string | null) => a !== null && a === b;
  const matches = [
    same(flagged.phone, other.phone) ? 'phone' : null,
    same(flagged.email, other.email) ? 'email' : null,
    same(flagged.home_key, other.home_key) ? 'household' : null,
  ].filter((m): m is string => m !== null);
  const blockedBy =
    flagged.is_test !== other.is_test
      ? REFUSED.test_and_real
      : flagged.customer_id && other.customer_id && flagged.customer_id !== other.customer_id
        ? REFUSED.two_customers
        : null;
  return {
    flagged_id: flagged.id,
    matches,
    blocked: blockedBy,
    records: details.map((p, i) => ({ ...p, do_not_contact: p.stage === 'do_not_contact' || blocked.has(p.id), counts: counts[i] })),
  };
}

/** Merges `removeId` into `keepId`, audit log included. Returns why not, or null when done (or done before). */
export async function mergeProspects(supabase: Admin, keepId: string, removeId: string, { actor, ip }: By): Promise<string | null> {
  const { data, error } = await supabase.rpc('merge_prospects', { p_keep: keepId, p_remove: removeId, p_by: actor.id, p_by_email: actor.email, p_ip: ip ?? null, p_wording_version: CONSENT_VERSION });
  if (error) throw error;
  const result = (data ?? {}) as { status?: string; reason?: string };
  if (result.status === 'merged' || result.status === 'already') return null;
  return REFUSED[result.reason ?? ''] ?? 'These two couldn’t be merged.';
}

/** "Not a duplicate": both stay, and the flag between them is cleared. Returns why not, or null. */
export async function notADuplicate(supabase: Admin, prospectId: string, otherId: string, { actor, ip }: By): Promise<string | null> {
  const { data, error } = await supabase
    .from('prospects')
    .update({ duplicate_of: null, updated_at: new Date().toISOString() })
    .eq('id', prospectId)
    .eq('duplicate_of', otherId)
    .is('merged_at', null)
    .select('id');
  if (error) throw error;
  if (!data?.length) return REFUSED.not_flagged;
  await recordAdminAction(supabase, { actor, action: 'sales.prospect.not_duplicate', targetType: 'prospect', targetId: prospectId, details: { other_id: otherId }, ip });
  return null;
}
