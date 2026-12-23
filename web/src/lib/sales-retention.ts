import type { createAdminClient } from '@/lib/supabase/admin';

/**
 * The daily clean-up of old field-sales records (docs/phase-2/consent-and-privacy.md
 * "Retention"). The rules are in the database, anonymize_old_sales_records(): someone who never
 * booked and had no contact for 18 months loses their name, contact and address; a visit or
 * hand-out never linked to anyone loses its address and notes after 24 months. The rows stay, so
 * past reports don't change. Can't be undone. Server only.
 */
export async function anonymizeOldSalesRecords(supabase: ReturnType<typeof createAdminClient>) {
  const { data, error } = await supabase.rpc('anonymize_old_sales_records', {});
  if (error) throw error;
  return data;
}
