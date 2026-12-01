import type { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';

/**
 * "Well above the estimate" (client 2026-12-01): intake then needs a note or photo, and the
 * customer is texted before the charge. The owner sets the threshold in Mission Control
 * (app_settings key 'intake_threshold'): a percentage, a dollar amount, or both. With both,
 * the larger allowance applies (client 2026-12-01: "10% or $10, whichever is more"). That is
 * also the default until something is saved. Saving both blank turns the step off.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

export interface IntakeThreshold {
  percent: number | null;
  dollars: number | null;
}

const SETTINGS_KEY = 'intake_threshold';
export const DEFAULT_INTAKE_THRESHOLD: IntakeThreshold = { percent: 10, dollars: 10 };

/** Is the final total more than the threshold above the estimate? */
export function isOverEstimate(estimate: number, total: number, { percent, dollars }: IntakeThreshold): boolean {
  const over = Math.round((total - estimate) * 100);
  if (!(estimate > 0) || over <= 0) return false;
  // In cents. The customer is allowed whichever limit is more
  const limits = [percent === null ? null : Math.round(estimate * percent), dollars === null ? null : Math.round(dollars * 100)].filter((n): n is number => n !== null);
  return limits.length > 0 && over > Math.max(...limits);
}

export async function getIntakeThreshold(supabase: AdminClient): Promise<IntakeThreshold> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
  if (error) throw error;
  if (!data) return DEFAULT_INTAKE_THRESHOLD;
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
