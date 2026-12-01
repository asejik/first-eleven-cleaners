import type { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';

/**
 * "Well above the estimate" (client 2026-12-01): intake then needs a note or photo, and the
 * customer is texted before the charge. The owner sets the threshold in Mission Control
 * (app_settings key 'intake_threshold'): a percentage, a dollar amount, or both (either one
 * trips it). Both blank: the step is off.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

export interface IntakeThreshold {
  percent: number | null;
  dollars: number | null;
}

const SETTINGS_KEY = 'intake_threshold';

/** Is the final total more than the threshold above the estimate? */
export function isOverEstimate(estimate: number, total: number, { percent, dollars }: IntakeThreshold): boolean {
  const over = Math.round((total - estimate) * 100);
  if (!(estimate > 0) || over <= 0) return false;
  return (percent !== null && over > Math.round(estimate * percent)) || (dollars !== null && over > Math.round(dollars * 100));
}

export async function getIntakeThreshold(supabase: AdminClient): Promise<IntakeThreshold> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
  if (error) throw error;
  const value = (data?.value || {}) as Partial<IntakeThreshold>;
  const amount = (n: unknown) => (typeof n === 'number' && n >= 0 ? n : null);
  return { percent: amount(value.percent), dollars: amount(value.dollars) };
}

export async function saveIntakeThreshold(supabase: AdminClient, threshold: IntakeThreshold, by: string): Promise<void> {
  const { error } = await supabase
    .from('app_settings')
    .upsert({ key: SETTINGS_KEY, value: threshold as unknown as Json, updated_at: new Date().toISOString(), updated_by: by });
  if (error) throw error;
}
