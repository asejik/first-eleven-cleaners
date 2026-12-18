import type { createAdminClient } from '@/lib/supabase/admin';
import { toE164 } from '@/lib/phone';

/**
 * The $15 card (client 2026-12-18): "$15 off the first order", and "if a rep's code is written
 * on the card instead of a driver's, the neighbour should get the same $15". Any active rep
 * code (field or driver) gives a new customer $15 off the first order, kept apart from promo
 * codes on orders.intro_discount. It's money like a friend's code, so members get it too. A
 * friend's code is the one $15 (never both); with a promo code, the bigger discount wins.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

// The same $15 as a friend's code (REFERRAL_AMOUNT); written here so the booking screens can
// use this file without the referral code's server imports
export const INTRO_DISCOUNT = 15;
export const INTRO_LABEL = 'Introductory discount';
export const INTRO_ACCEPTED_LINE = `Code accepted: $${INTRO_DISCOUNT} off your first order for new customers`;
// "Who gave you this card?" (client 2026-12-18): nothing on screen ever says whether it matched
export const CARD_SHARER_LABEL = 'Who gave you this card? (optional)';
export const CARD_SHARER_HELP = `Their mobile number. If they're a First Eleven customer, they get $${INTRO_DISCOUNT} of credit once your first order is delivered and paid.`;
export const INTRO_RETURNING_LINE = `Thanks for coming back! The $${INTRO_DISCOUNT} off is for a first order, so this booking is at the usual price.`;

/**
 * A new customer: no order that went ahead or is booked, under this account, this email or
 * this phone number. A cancelled order doesn't count.
 */
export async function isFirstOrderCustomer(
  supabase: AdminClient,
  who: { customerId?: string | null; email?: string | null; phone?: string | null }
): Promise<boolean> {
  const ids = new Set<string>();
  if (who.customerId) ids.add(who.customerId);
  const email = who.email?.trim();
  if (email) {
    // Stored as typed, so compared whatever the capitals (% and _ are literal here)
    const { data } = await supabase.from('customers').select('id').ilike('email', email.replace(/[\\%_]/g, (c) => `\\${c}`)).limit(10);
    for (const row of data || []) ids.add(row.id);
  }
  const phone = toE164(who.phone);
  if (phone) {
    const { data } = await supabase.from('customers').select('id').eq('phone', phone).limit(10);
    for (const row of data || []) ids.add(row.id);
  }
  if (ids.size === 0) return true;
  const { count, error } = await supabase
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .in('customer_id', [...ids])
    .neq('status', 'cancelled');
  if (error) throw error;
  return (count ?? 0) === 0;
}
