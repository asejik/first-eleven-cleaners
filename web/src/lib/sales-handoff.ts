import { createHmac, timingSafeEqual } from 'node:crypto';
import type { createAdminClient } from '@/lib/supabase/admin';
import { ROUTES, SUPPORT_EMAIL, getAppBaseUrl } from '@/lib/constants';
import { LEGAL_NAME } from '@/lib/legal';
import { toE164 } from '@/lib/phone';
import { escapeHtml, greetingFirstName } from '@/lib/sanitize';
import { SUBJECT_COLUMNS, cancelOpenFollowUps, suppressedIds } from '@/lib/sales-contact';
import { addDaysToDate, texasDate } from '@/lib/texas-time';

/**
 * "Book with them" (docs/phase-2/data-model.md "Booking hand-off", AT-7, AT-8). Server only.
 * The associate's phone shows a QR code of /book?rep=CODE#lead=TOKEN. The token names the
 * prospect, is signed, and works for 14 days. It fills in the booking form and, once booked,
 * ties the order to the prospect. It never changes a price, an offer or the card hold, and a
 * wrong or old token never stops a booking.
 *
 * The token opens someone's contact details, so it sits in the part of the address after "#":
 * browsers never send that to a server, so it's in no log, and the form removes it at once.
 */
type Admin = ReturnType<typeof createAdminClient>;

export const LEAD_LINK_DAYS = 14;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function signature(prospectId: string, issued: string): string {
  const pepper = process.env.SUPABASE_SERVICE_ROLE_KEY || 'local-dev-pepper';
  return createHmac('sha256', pepper).update(`lead:${prospectId}:${issued}`).digest('hex').slice(0, 32);
}

export function leadToken(prospectId: string, now: Date = new Date()): string {
  const issued = texasDate(now).replace(/-/g, '');
  return `${prospectId}.${issued}.${signature(prospectId, issued)}`;
}

/** The prospect a token names, or null when it's altered, or more than 14 days old. */
export function readLeadToken(token: string | null | undefined, now: Date = new Date()): string | null {
  const [prospectId, issued, sig] = String(token || '').split('.');
  if (!UUID_RE.test(prospectId || '') || !/^\d{8}$/.test(issued || '') || !sig) return null;
  const expected = Buffer.from(signature(prospectId, issued));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const issuedDate = `${issued.slice(0, 4)}-${issued.slice(4, 6)}-${issued.slice(6, 8)}`;
  return addDaysToDate(issuedDate, LEAD_LINK_DAYS) < texasDate(now) ? null : prospectId;
}

/** The booking address for a prospect, without the site's name (the phone adds its own). */
export const leadPath = (prospectId: string, code: string, now: Date = new Date()) =>
  `${ROUTES.book}?rep=${encodeURIComponent(code)}#lead=${leadToken(prospectId, now)}`;

/** The code an associate books with: the one on today's plan, else their first active one. */
export async function associateCode(supabase: Admin, associateId: string): Promise<string | null> {
  const [plans, codes] = await Promise.all([
    supabase.from('sales_assignments').select('rep_code').eq('associate_id', associateId).eq('assignment_date', texasDate()),
    supabase.from('reps').select('code').eq('login_customer_id', associateId).eq('active', true).order('code').limit(20),
  ]);
  if (plans.error) throw plans.error;
  if (codes.error) throw codes.error;
  const mine = (codes.data || []).map((c) => c.code);
  const planned = (plans.data || []).map((p) => p.rep_code).find((c) => c && mine.includes(c));
  return planned ?? mine[0] ?? null;
}

const LEAD_COLUMNS = `${SUBJECT_COLUMNS}, full_name, unit, zip, customer_id, merged_at, duplicate_of` as const;

/** The prospect a token names; one merged into another since is followed to the one that's kept. Null once erased. */
async function leadProspect(supabase: Admin, prospectId: string) {
  const read = async (id: string) => {
    const { data, error } = await supabase.from('prospects').select(LEAD_COLUMNS).eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  };
  const found = await read(prospectId);
  if (found?.erased_at) return null;
  if (!found?.merged_at) return found;
  const kept = found.duplicate_of ? await read(found.duplicate_of) : null;
  return kept?.merged_at ? null : kept;
}

export interface LeadPrefill {
  full_name: string;
  phone: string;
  email: string;
  street: string;
  unit: string;
  zip: string;
}

/**
 * What the booking form fills in, or null: a wrong or old token, someone who has booked already,
 * or someone who asked not to be contacted.
 */
export async function leadPrefill(supabase: Admin, token: string): Promise<LeadPrefill | null> {
  const id = readLeadToken(token);
  if (!id) return null;
  const p = await leadProspect(supabase, id);
  if (!p || p.customer_id || p.stage === 'customer' || p.stage === 'do_not_contact') return null;
  if ((await suppressedIds(supabase, [p])).has(p.id)) return null;
  return { full_name: p.full_name, phone: p.phone ?? '', email: p.email ?? '', street: p.street ?? '', unit: p.unit ?? '', zip: p.zip ?? '' };
}

/**
 * After a booking made from a link: the order carries the prospect, and the prospect is Booked,
 * linked to the customer, with nothing left to follow up. Only when the booking's phone or email
 * is the prospect's own: a neighbour using a passed-on link is a booking for the associate's
 * code, not this prospect's. A signed-in booking belongs to the account, so the account's own
 * phone or email is compared, not what was typed. Only the first booking counts: a later one
 * from the same link is an ordinary order. Returns whether it was linked.
 */
export async function linkBookingToLead(
  supabase: Admin,
  { token, orderId, customerId, signedIn, email, phone }: { token: string; orderId: string; customerId: string; signedIn: boolean; email: string; phone: string }
): Promise<boolean> {
  const id = readLeadToken(token);
  if (!id) return false;
  const p = await leadProspect(supabase, id);
  if (!p || p.customer_id) return false;
  let who: { phone: string | null; email: string | null } = { phone, email };
  if (signedIn) {
    const { data, error } = await supabase.from('customers').select('phone, email').eq('id', customerId).maybeSingle();
    if (error) throw error;
    if (!data) return false;
    who = data;
  }
  const samePhone = Boolean(p.phone) && toE164(who.phone) === p.phone;
  const sameEmail = Boolean(p.email) && who.email?.trim().toLowerCase() === p.email;
  if (!samePhone && !sameEmail) return false;

  const { error: orderErr } = await supabase.from('orders').update({ prospect_id: p.id }).eq('id', orderId);
  if (orderErr) throw orderErr;
  // "Do not contact" and "Customer" stay as they are
  const keepStage = p.stage === 'do_not_contact' || p.stage === 'customer';
  const { error } = await supabase
    .from('prospects')
    .update({ customer_id: customerId, ...(keepStage ? {} : { stage: 'booked' }), updated_at: new Date().toISOString() })
    .eq('id', p.id);
  if (error) throw error;
  await cancelOpenFollowUps(supabase, p.id, 'booked');
  return true;
}

/**
 * Emailing the link stays off until the business gives its postal address: US rules (CAN-SPAM)
 * require one in this kind of email, with a way to opt out. Set SALES_EMAIL_POSTAL_ADDRESS to
 * turn it on.
 */
export const leadEmailAddress = () => process.env.SALES_EMAIL_POSTAL_ADDRESS?.trim() || null;

export function buildLeadEmail({ name, associate, path, postalAddress }: { name: string; associate: string | null; path: string; postalAddress: string }): { subject: string; html: string } {
  const link = `${getAppBaseUrl()}${path}`;
  const from = associate ? `${greetingFirstName(associate, 'Your First Eleven associate')} from First Eleven Cleaners` : 'First Eleven Cleaners';
  return {
    subject: 'Your First Eleven Cleaners booking link',
    html: `
<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #0B1F3A;">
  <h1 style="font-size: 20px;">Book your first pickup</h1>
  <p>Hi ${escapeHtml(greetingFirstName(name, 'there'))},</p>
  <p>It was good to meet you. Here is your link to book a pickup when it suits you. Your details are filled in already, and you can change them.</p>
  <p style="margin: 24px 0;"><a href="${escapeHtml(link)}" style="background: #0B1F3A; color: #ffffff; padding: 14px 24px; border-radius: 8px; text-decoration: none; font-weight: bold;">Book a pickup</a></p>
  <p>The link works for ${LEAD_LINK_DAYS} days. Please don’t pass it on: it shows your contact details.</p>
  <p>${escapeHtml(from)}</p>
  <hr style="border: none; border-top: 1px solid #ddd; margin: 24px 0;" />
  <p style="font-size: 12px; color: #555;">You’re getting this because you agreed to hear from us by email. <a href="mailto:${SUPPORT_EMAIL}?subject=Unsubscribe" style="color: #555;">Unsubscribe</a><br />${escapeHtml(LEGAL_NAME)}, ${escapeHtml(postalAddress)}</p>
</div>`,
  };
}
