import { randomInt } from 'node:crypto';
import type { createAdminClient } from '@/lib/supabase/admin';
import { getAppBaseUrl } from '@/lib/constants';
import { greetingFirstName } from '@/lib/sanitize';
import { sendContactMessage } from '@/lib/messaging/contact';
import { reportError } from '@/lib/error-reporting';
import { toE164 } from '@/lib/phone';

/**
 * Referrals and account credit (client 2026-10-10): Give $15 / Get $15. Everyone has a personal
 * code and link in their account. A new customer gets $15 off their first order (the order
 * minimum still applies); the referrer gets $15 of account credit when that order is
 * delivered. Members included. Account credit (referral rewards, Make It Right) is money, not
 * a promo: it applies to members too, and is used up when intake charges the next order.
 */
type AdminClient = ReturnType<typeof createAdminClient>;

export const REFERRAL_AMOUNT = 15;
export const REFERRAL_PATH = '/r';

/** Letters only from the first name (up to 6), then 4 characters that can't be misread. */
export function makeReferralCode(fullName: string | null | undefined): string {
  const name = String(fullName ?? '')
    .split(/\s+/)[0]
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 6) || 'F11';
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let tail = '';
  for (let i = 0; i < 4; i++) tail += alphabet[randomInt(alphabet.length)];
  return `${name}${tail}`;
}

export function normalizeReferralCode(code: string | null | undefined): string {
  return String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
}

export function referralLink(code: string): string {
  return `${getAppBaseUrl()}${REFERRAL_PATH}/${code}`;
}

/** The customer's code, made the first time they look. */
export async function getOrCreateReferralCode(supabase: AdminClient, customer: { id: string; full_name?: string | null }): Promise<string> {
  const { data: existing } = await supabase.from('referral_codes').select('code').eq('customer_id', customer.id).maybeSingle();
  if (existing?.code) return existing.code;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = makeReferralCode(customer.full_name);
    const { error } = await supabase.from('referral_codes').insert({ customer_id: customer.id, code });
    if (!error) return code;
    // Someone else's code, or this customer's made a moment ago
    const { data: again } = await supabase.from('referral_codes').select('code').eq('customer_id', customer.id).maybeSingle();
    if (again?.code) return again.code;
  }
  throw new Error('Could not make a referral code');
}

/** The customer whose code this is, if any. */
export async function referrerForCode(supabase: AdminClient, rawCode: string): Promise<{ customerId: string; code: string } | null> {
  const code = normalizeReferralCode(rawCode);
  if (code.length < 4) return null;
  const { data } = await supabase.from('referral_codes').select('customer_id, code').eq('code', code).maybeSingle();
  return data ? { customerId: data.customer_id, code: data.code } : null;
}

/**
 * Can this booking use a friend's code? Only a new customer (no order that went ahead or is
 * booked, and never referred before), and never their own code.
 */
export async function checkReferralForBooking(
  supabase: AdminClient,
  rawCode: string,
  booker: { customerId: string | null; email: string }
): Promise<{ ok: true; referrerId: string; code: string } | { ok: false; error: string }> {
  const referrer = await referrerForCode(supabase, rawCode);
  if (!referrer) return { ok: false, error: "That referral code wasn't found. Please check it and try again." };
  if (booker.customerId && booker.customerId === referrer.customerId) return { ok: false, error: "You can't use your own referral code. Share it with a friend instead." };
  const { data: referrerRow } = await supabase.from('customers').select('email').eq('id', referrer.customerId).maybeSingle();
  if (referrerRow?.email && referrerRow.email.toLowerCase() === booker.email.trim().toLowerCase()) {
    return { ok: false, error: "You can't use your own referral code. Share it with a friend instead." };
  }
  if (booker.customerId) {
    const { count } = await supabase.from('orders').select('id', { count: 'exact', head: true }).eq('customer_id', booker.customerId).neq('status', 'cancelled');
    if ((count ?? 0) > 0) return { ok: false, error: 'Referral codes are for a first order. Welcome back!' };
    const { data: referred } = await supabase.from('referrals').select('status').eq('referred_customer_id', booker.customerId).maybeSingle();
    if (referred && referred.status !== 'pending') return { ok: false, error: 'Referral codes are for a first order. Welcome back!' };
  }
  return { ok: true, referrerId: referrer.customerId, code: referrer.code };
}

/**
 * Records the referral on the new customer's first order (once per new customer). Source
 * 'card': the customer who shared a rep's card, named by "Who gave you this card?" (2026-12-18).
 */
export async function recordReferral(
  supabase: AdminClient,
  r: { referrerId: string; referredId: string; orderId: string; code: string; source?: 'code' | 'card' }
): Promise<void> {
  const { error } = await supabase
    .from('referrals')
    .upsert(
      { referrer_customer_id: r.referrerId, referred_customer_id: r.referredId, referred_order_id: r.orderId, code: r.code, status: 'pending', source: r.source ?? 'code' },
      { onConflict: 'referred_customer_id' }
    );
  if (error) reportError('referrals/record', error, { details: `Order ${r.orderId}: referral not recorded` });
}

const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'north', 'south', 'east', 'west']);
const UNIT_WORDS = /\b(apt|apartment|unit|suite|ste|no|number)\b/g;

/**
 * One home, however it's typed: house number, the street's name (so "Main St" and "Main
 * Street" match), the unit (a neighbour in another apartment is someone else) and the ZIP.
 */
export function homeKey(a: { street?: string | null; unit?: string | null; zip?: string | null }): string {
  const words = String(a.street ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const number = /^\d/.test(words[0] ?? '') ? words.shift() : '';
  const name = words.find((w) => !DIRECTIONS.has(w)) ?? '';
  const unit = String(a.unit ?? '').toLowerCase().replace(UNIT_WORDS, '').replace(/[^a-z0-9]/g, '');
  const zip = String(a.zip ?? '').replace(/\D/g, '').slice(0, 5);
  return [number, name, unit, zip].join('|');
}

/**
 * "Who gave you this card?" (client 2026-12-18): the customer behind the number typed, if they
 * can earn the $15. A customer (not staff) with a paid, delivered order, who isn't the booker: not
 * the same account, email, phone or address. The number is only looked up, never stored, and
 * the booking never says whether it matched.
 */
export async function findCardSharer(
  supabase: AdminClient,
  rawPhone: string | null | undefined,
  booker: { customerId: string; email: string; phone: string; street: string; unit?: string | null; zip: string }
): Promise<string | null> {
  const phone = toE164(rawPhone);
  if (!phone || phone === toE164(booker.phone)) return null;
  const { data: candidates } = await supabase.from('customers').select('id, email, role').eq('phone', phone).limit(5);
  for (const c of candidates || []) {
    if (c.id === booker.customerId || (c.role && c.role !== 'customer')) continue;
    if (c.email && c.email.trim().toLowerCase() === booker.email.trim().toLowerCase()) continue;
    // A delivered order they paid for (not one delivered on an override and never paid)
    const { count } = await supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('customer_id', c.id)
      .eq('status', 'delivered')
      .eq('payment_status', 'charged');
    if (!count) continue;
    const { data: addresses } = await supabase.from('addresses').select('street, unit, zip').eq('customer_id', c.id).limit(50);
    const bookerHome = homeKey(booker);
    const sameAddress = (addresses || []).some((a) => homeKey(a) === bookerHome);
    if (sameAddress) continue;
    return c.id;
  }
  return null;
}

/** Account credit available: grants minus what has been used. */
export async function creditBalance(supabase: AdminClient, customerId: string): Promise<number> {
  const { data } = await supabase.from('customer_credits').select('amount').eq('customer_id', customerId).limit(1000);
  const cents = (data || []).reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0);
  return Math.max(0, cents) / 100;
}

/**
 * The referrer's $15 once the referred first order is delivered and paid in full (client
 * 2026-12-18: "once the first order is delivered and paid"). Called on delivery and again when
 * a Payment Needed order is paid. Once per referral (a unique index guards a second grant).
 * Tells the referrer, never naming who was referred.
 */
export async function rewardReferralForDeliveredOrder(supabase: AdminClient, orderId: string): Promise<boolean> {
  const { data: referral } = await supabase
    .from('referrals')
    .select('id, referrer_customer_id, referred_customer_id, status, source')
    .eq('referred_order_id', orderId)
    .maybeSingle();
  if (!referral || referral.status !== 'pending') return false;
  const { data: order } = await supabase.from('orders').select('status, payment_status').eq('id', orderId).maybeSingle();
  if (order?.status !== 'delivered' || order.payment_status !== 'charged') return false;
  const fromCard = referral.source === 'card';
  const { error } = await supabase.from('customer_credits').insert({
    customer_id: referral.referrer_customer_id,
    amount: REFERRAL_AMOUNT,
    reason: 'referral_reward',
    referral_id: referral.id,
    order_id: orderId,
    note: fromCard ? 'Someone you shared your card with had their first order delivered' : 'A friend you referred had their first order delivered',
    created_by: 'Referral',
  });
  if (error) return false; // already granted
  const { data: moved } = await supabase
    .from('referrals')
    .update({ status: 'rewarded', rewarded_at: new Date().toISOString() })
    .eq('id', referral.id)
    .eq('status', 'pending')
    .select('id');
  if (!moved || moved.length === 0) {
    // A full refund or lost chargeback voided it a moment ago: take the credit straight back
    // (once: a unique index guards a second reversal)
    await supabase.from('customer_credits').insert({
      customer_id: referral.referrer_customer_id,
      amount: -REFERRAL_AMOUNT,
      reason: 'referral_reversed',
      referral_id: referral.id,
      order_id: orderId,
      note: 'Referral credit taken back: the first order was refunded or charged back',
      created_by: 'Referral',
    });
    return false;
  }

  const { data: referrer } = await supabase.from('customers').select('full_name, phone, email, sms_consent').eq('id', referral.referrer_customer_id).maybeSingle();
  if (referrer) {
    const sent = await sendContactMessage({
      phone: referrer.phone,
      email: referrer.email,
      smsConsent: Boolean(referrer.sms_consent),
      title: `You've earned $${REFERRAL_AMOUNT} credit`,
      body: `First Eleven Cleaners: Thanks, ${greetingFirstName(referrer.full_name, 'there')}! ${fromCard ? 'Someone you shared your card with' : 'A friend you referred'} just had their first order delivered, so $${REFERRAL_AMOUNT} of credit is on your account. It comes off your next order automatically.`,
    });
    if (!sent.ok) reportError('referrals/notify', sent.error, { details: `Referral ${referral.id}: reward message not sent` });
  }
  return true;
}

/**
 * Wherever an order becomes paid after it was delivered (Payment Needed recovery, a total
 * approved late, Square's webhook): the referrer's $15 lands now. Never fails the payment.
 */
export async function rewardReferralIfDue(supabase: AdminClient, orderId: string, source: string): Promise<void> {
  try {
    await rewardReferralForDeliveredOrder(supabase, orderId);
  } catch (err) {
    reportError(source, err, { details: `Order ${orderId}: referral reward not checked after payment` });
  }
}

/**
 * The referred first order was fully refunded, or its chargeback was lost (client 2026-12-18):
 * a referral not yet rewarded is voided so it never pays; a rewarded one takes the $15 back off
 * the referrer's unused credit. If they have already spent some of it, only what is left is
 * taken, and the owner gets an alert (never a note on the order: the customer can read those,
 * and would know who shared the card). Once per referral: the status moves first, so a second
 * refund or webhook does nothing.
 */
export type ReferralReversal = 'none' | 'voided' | 'reversed' | 'short';

export async function reverseReferralForOrder(
  supabase: AdminClient,
  orderId: string,
  why: 'refund' | 'chargeback',
  by = 'Referral'
): Promise<ReferralReversal> {
  const { data: referral } = await supabase
    .from('referrals')
    .select('id, referrer_customer_id, status, source')
    .eq('referred_order_id', orderId)
    .maybeSingle();
  if (!referral || (referral.status !== 'pending' && referral.status !== 'rewarded')) return 'none';
  const { data: moved } = await supabase.from('referrals').update({ status: 'void' }).eq('id', referral.id).eq('status', referral.status).select('id');
  if (!moved || moved.length === 0) return 'none'; // another refund or webhook got here first
  if (referral.status === 'pending') {
    // The $15 may have been granted a moment ago, before its status moved to rewarded
    const { data: granted } = await supabase.from('customer_credits').select('id').eq('referral_id', referral.id).eq('reason', 'referral_reward').maybeSingle();
    if (!granted) return 'voided';
  }

  const what = why === 'refund' ? 'was fully refunded' : 'was charged back';
  const take = Math.min(REFERRAL_AMOUNT, await creditBalance(supabase, referral.referrer_customer_id));
  if (take > 0) {
    const { error } = await supabase.from('customer_credits').insert({
      customer_id: referral.referrer_customer_id,
      amount: -take,
      reason: 'referral_reversed',
      referral_id: referral.id,
      order_id: orderId,
      note: `Referral credit taken back: the first order ${what}`,
      created_by: by,
    });
    if (error) reportError('referrals/reverse', error, { alert: true, details: `Referral ${referral.id}: credit not taken back after the order ${what}` });
  }
  if (take >= REFERRAL_AMOUNT) return 'reversed';

  const spent = (REFERRAL_AMOUNT - take).toFixed(2);
  const { data: order } = await supabase.from('orders').select('order_number').eq('id', orderId).maybeSingle();
  const label = order?.order_number ? `Order #${order.order_number}` : `Order ${orderId}`;
  const sharer = referral.source === 'card' ? 'the customer who shared the card' : 'the referring customer';
  reportError(
    `referrals/reverse/${referral.id}`,
    `${label} ${what}, but $${spent} of the $${REFERRAL_AMOUNT} referral credit given to ${sharer} was already spent, so it could not be taken back.`,
    { alert: true }
  );
  return 'short';
}

/** A full refund or lost chargeback: the referral comes back off. Never fails what called it. */
export async function reverseReferralIfDue(supabase: AdminClient, orderId: string, why: 'refund' | 'chargeback', source: string): Promise<void> {
  try {
    await reverseReferralForOrder(supabase, orderId, why);
  } catch (err) {
    reportError(source, err, { details: `Order ${orderId}: referral credit not checked after the ${why}` });
  }
}

async function creditUsedOnOrder(supabase: AdminClient, orderId: string): Promise<number | null> {
  const { data: used } = await supabase.from('customer_credits').select('amount').eq('order_id', orderId).eq('reason', 'used').maybeSingle();
  return used ? Math.abs(Number(used.amount)) : null;
}

/** What applyCreditToOrder would take off, without recording anything (intake preview). */
export async function previewCreditForOrder(supabase: AdminClient, customerId: string, orderId: string, total: number): Promise<number> {
  return (await creditUsedOnOrder(supabase, orderId)) ?? Math.min(await creditBalance(supabase, customerId), Math.max(0, total));
}

/**
 * Uses the customer's credit on an order being charged at intake: returns how much to take
 * off. Recorded once per order (a unique index guards a second use).
 */
export async function applyCreditToOrder(supabase: AdminClient, customerId: string, orderId: string, total: number, by = 'Intake'): Promise<number> {
  const used = await creditUsedOnOrder(supabase, orderId);
  if (used !== null) return used;
  const apply = Math.min(await creditBalance(supabase, customerId), Math.max(0, total));
  if (apply <= 0) return 0;
  const { error } = await supabase.from('customer_credits').insert({
    customer_id: customerId,
    amount: -apply,
    reason: 'used',
    order_id: orderId,
    note: 'Used on this order at intake',
    created_by: by,
  });
  if (error) return 0;
  return apply;
}
