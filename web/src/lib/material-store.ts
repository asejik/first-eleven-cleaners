import type { createAdminClient } from '@/lib/supabase/admin';
import type { TablesInsert } from '@/types/database';

type Admin = ReturnType<typeof createAdminClient>;
type HandOut = Omit<TablesInsert<'material_issues'>, 'kind' | 'client_id'> & { client_id: string };

/**
 * Saves a hand-out once per client_id, however often the phone sends it (weak-signal.md).
 * 'taken' means the client_id belongs to someone else's hand-out.
 */
export async function saveHandOut(supabase: Admin, row: HandOut): Promise<'saved' | 'already' | 'taken'> {
  const { error } = await supabase.from('material_issues').insert({ ...row, kind: 'handed_out' });
  if (!error) return 'saved';
  if (error.code !== '23505') throw error;
  const { data, error: readErr } = await supabase.from('material_issues').select('associate_id').eq('client_id', row.client_id).maybeSingle();
  if (readErr) throw readErr;
  return data?.associate_id === row.associate_id ? 'already' : 'taken';
}
