import type { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/database';

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * The Phase 2 switch (docs/phase-2/deployment.md): every sales screen and API sits behind it.
 * A Mission Control setting (app_settings 'sales_switch'), so it needs no release:
 *   off        – nobody, the owner included, reaches a sales screen or API
 *   field_test – the owner and the staff on the list
 *   on         – the owner, sales managers and associates
 * Drivers with a referral-card code keep today's /rep page whatever the switch says.
 */
export type SalesMode = 'off' | 'field_test' | 'on';

export interface SalesSwitch {
  mode: SalesMode;
  /** customers.id of the staff in the field test */
  testers: string[];
}

export const SALES_MODES: readonly SalesMode[] = ['off', 'field_test', 'on'];
export const DEFAULT_SALES_SWITCH: SalesSwitch = { mode: 'off', testers: [] };
const SETTINGS_KEY = 'sales_switch';

/** The roles a sales screen or API is ever for. */
const SALES_ROLES = new Set(['admin', 'sales_manager', 'rep']);

function clean(value: unknown): SalesSwitch {
  const v = (value ?? {}) as Partial<SalesSwitch>;
  const mode = SALES_MODES.includes(v.mode as SalesMode) ? (v.mode as SalesMode) : 'off';
  const testers = Array.isArray(v.testers) ? v.testers.filter((t): t is string => typeof t === 'string') : [];
  return { mode, testers };
}

/** Off when the setting can't be read: a sales screen never opens by mistake. */
export async function getSalesSwitch(supabase: AdminClient): Promise<SalesSwitch> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
  if (error || !data?.value) return DEFAULT_SALES_SWITCH;
  return clean(data.value);
}

export async function saveSalesSwitch(supabase: AdminClient, settings: SalesSwitch, by: string): Promise<void> {
  const { error } = await supabase
    .from('app_settings')
    .upsert({ key: SETTINGS_KEY, value: clean(settings) as unknown as Json, updated_at: new Date().toISOString(), updated_by: by });
  if (error) throw error;
}

/** Whether this signed-in staff member can use the sales tools now. */
export function salesOpenFor(settings: SalesSwitch, who: { id: string; role: string | null | undefined }): boolean {
  if (!who.role || !SALES_ROLES.has(who.role)) return false;
  if (settings.mode === 'off') return false;
  if (settings.mode === 'on') return true;
  return who.role === 'admin' || settings.testers.includes(who.id);
}
