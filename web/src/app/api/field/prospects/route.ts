import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { CONSENT_VERSION, FOLLOW_UP_MAX_DAYS, ProspectSchema, followUpChannels, type ProspectInput } from '@/lib/sales-prospects';
import { isUsableHomeKey, visitTime } from '@/lib/field-visits';
import { getSalesSwitch } from '@/lib/sales-switch';
import { homeKey } from '@/lib/home-key';
import { toE164 } from '@/lib/phone';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * New prospect (docs/phase-2/screens.md, data-model.md "Duplicate checks", AT-3, AT-4, AT-9).
 * Sent by the field app's weak-signal queue: every save, duplicates included, is one prospects
 * row with the phone's client_id, so a re-send is saved once.
 *
 * Duplicate checks, before anything is saved, by E.164 phone, lower-case email and household:
 *   - a customer: saved as stage "customer", linked to them; the associate sees only
 *     "Already a First Eleven customer", never their details;
 *   - the associate's own prospect, with the same phone or email and nothing that contradicts it:
 *     the new row is merged into it at once (duplicate_of and merged_at), and the consent and
 *     follow-up go on that prospect; the same household alone (a spouse, say) or different
 *     details are saved as their own prospect, flagged for the manager;
 *   - another associate's prospect: saved and flagged for the manager (duplicate_of), and the
 *     associate is told nothing about it.
 * Consent: one consent_records row per channel the person can be reached on, ticked or not,
 * with the wording version, "in_person", the associate and the time (added to the associate's
 * own prospect, only the ticked ones: an unticked box never withdraws earlier consent). A follow-up needs consent
 * for its channel, and none is set for anyone on the do-not-contact list; a refused follow-up
 * never loses the prospect.
 */
export const dynamic = 'force-dynamic';

type Admin = ReturnType<typeof createAdminClient>;
type Saved = { id: string; owner_id: string | null; stage: string; duplicate_of: string | null; merged_at: string | null; created_at: string };
const SAVED_COLUMNS = 'id, owner_id, stage, duplicate_of, merged_at, created_at';

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const CUSTOMER_NOTICE = 'Already a First Eleven customer.';
const OWN_NOTICE = 'Already in your prospects: added to them.';
const DNC_NOTICE = 'Saved, but do not knock: this person or address is on the do-not-contact list.';

/** The prospect the consent and follow-up belong to: the one this row was merged into, else itself. */
const targetOf = (row: Saved) => (row.merged_at && row.duplicate_of ? row.duplicate_of : row.id);

function noticeFor(row: Saved, extra: string | null): string {
  const base = row.stage === 'customer' ? CUSTOMER_NOTICE : row.merged_at ? OWN_NOTICE : row.stage === 'do_not_contact' ? DNC_NOTICE : 'Prospect saved.';
  return extra ? `${base} ${extra}` : base;
}

async function findCustomer(supabase: Admin, phone: string | null, email: string | null): Promise<string | null> {
  const [byPhone, byEmail] = await Promise.all([
    phone ? supabase.from('customers').select('id').eq('role', 'customer').eq('phone', phone).limit(1) : Promise.resolve({ data: [], error: null }),
    email ? supabase.from('customers').select('id').eq('role', 'customer').ilike('email', escapeLike(email)).limit(1) : Promise.resolve({ data: [], error: null }),
  ]);
  if (byPhone.error) throw byPhone.error;
  if (byEmail.error) throw byEmail.error;
  return byPhone.data?.[0]?.id ?? byEmail.data?.[0]?.id ?? null;
}

type Found = { id: string; owner_id: string | null; phone: string | null; email: string | null; created_at: string };

/**
 * Existing prospects (not merged away) with the same phone, email or household. `merge`: the
 * associate's own prospect with the same phone or email and no other phone or email of its own,
 * so the consent ticked now is about the details it holds. `flag`: any other match (the
 * associate's own by household or with different details, or another associate's), for the manager.
 */
async function findProspect(supabase: Admin, me: string, phone: string | null, email: string | null, key: string | null) {
  const cols = 'id, owner_id, phone, email, created_at';
  const lookups = [
    phone ? supabase.from('prospects').select(cols).is('merged_at', null).eq('phone', phone).limit(20) : null,
    email ? supabase.from('prospects').select(cols).is('merged_at', null).eq('email', email).limit(20) : null,
    key ? supabase.from('prospects').select(cols).is('merged_at', null).eq('home_key', key).limit(20) : null,
  ].filter((q): q is NonNullable<typeof q> => q !== null);
  const found: Found[] = [];
  for (const res of await Promise.all(lookups)) {
    if (res.error) throw res.error;
    for (const p of res.data || []) if (!found.some((f) => f.id === p.id)) found.push(p);
  }
  found.sort((a, b) => a.created_at.localeCompare(b.created_at));
  const sameContact = (p: Found) => (phone !== null && p.phone === phone) || (email !== null && p.email === email);
  const noConflict = (p: Found) => !(phone && p.phone && p.phone !== phone) && !(email && p.email && p.email !== email);
  const merge = found.find((p) => p.owner_id === me && sameContact(p) && noConflict(p)) ?? null;
  const flag = merge ? null : (found.find((p) => p.owner_id === me) ?? found[0] ?? null);
  return { merge, flag };
}

async function suppressed(supabase: Admin, phone: string | null, email: string | null, key: string | null): Promise<boolean> {
  const values = [phone && { kind: 'phone', value: phone }, email && { kind: 'email', value: email }, key && { kind: 'address', value: key }].filter(Boolean) as { kind: string; value: string }[];
  if (!values.length) return false;
  const { data, error } = await supabase.from('contact_suppressions').select('kind, value').in('value', values.map((v) => v.value)).limit(10);
  if (error) throw error;
  return (data || []).some((s) => values.some((v) => v.kind === s.kind && v.value === s.value));
}

/** The newest consent for a channel (consent_records rows are only ever added). */
async function hasConsent(supabase: Admin, prospectId: string, channel: 'phone' | 'email'): Promise<boolean> {
  const { data, error } = await supabase
    .from('consent_records')
    .select('granted, created_at')
    .eq('prospect_id', prospectId)
    .eq('channel', channel)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0]?.granted === true;
}

/**
 * The consent records for one save: one per channel the person can be reached on, ticked or not.
 * Added to the associate's own prospect, only the ticks: an unticked box on a second visit doesn't
 * withdraw consent given before (withdrawing is its own, explicit step).
 */
function consentRows(row: Saved, input: ProspectInput, phone: string | null, me: string) {
  const merged = Boolean(row.merged_at);
  return [phone ? { channel: 'phone' as const, granted: input.consent.phone } : null, input.email ? { channel: 'email' as const, granted: input.consent.email } : null]
    .filter((c): c is { channel: 'phone' | 'email'; granted: boolean } => c !== null)
    .filter((c) => !merged || c.granted)
    .map((c) => ({ prospect_id: targetOf(row), channel: c.channel, granted: c.granted, purpose: 'marketing', wording_version: CONSENT_VERSION, method: 'in_person', captured_by: me }));
}

/**
 * A re-send of a saved prospect whose consent never got written (the save stopped half way):
 * written now. Found by the associate and the time: consent rows on that prospect, by them, since
 * this row was saved.
 */
async function ensureConsent(supabase: Admin, row: Saved, input: ProspectInput, phone: string | null, me: string) {
  const rows = consentRows(row, input, phone, me);
  if (!rows.length) return;
  const { data, error } = await supabase.from('consent_records').select('id').eq('prospect_id', targetOf(row)).eq('captured_by', me).gte('created_at', row.created_at).limit(1);
  if (error) throw error;
  if (data && data.length) return;
  const { error: insertErr } = await supabase.from('consent_records').insert(rows);
  if (insertErr) throw insertErr;
}

/** Merged into the associate's own prospect: what it didn't have yet is filled in (safe to repeat). */
async function fillMerged(supabase: Admin, row: Saved, input: ProspectInput, phone: string | null, key: string | null) {
  if (!row.merged_at || !row.duplicate_of) return;
  const { data: existing, error } = await supabase.from('prospects').select('phone, email, street, interest').eq('id', row.duplicate_of).maybeSingle();
  if (error) throw error;
  if (!existing) return;
  const fill: Record<string, string | null> = {};
  if (!existing.phone && phone) fill.phone = phone;
  if (!existing.email && input.email) fill.email = input.email;
  if (!existing.street && input.street && key) Object.assign(fill, { street: input.street, unit: input.unit ?? null, zip: input.zip, home_key: key });
  if (!existing.interest && input.interest) fill.interest = input.interest;
  if (!Object.keys(fill).length) return;
  const { error: fillErr } = await supabase.from('prospects').update({ ...fill, updated_at: new Date().toISOString() }).eq('id', row.duplicate_of);
  if (fillErr) throw fillErr;
}

/**
 * The follow-up and the link to the visit. Both are safe to repeat, so a re-send of a saved
 * prospect finishes them if the first try stopped half way. Returns a note when a follow-up
 * was asked for but not set.
 */
async function finish(supabase: Admin, row: Saved, input: ProspectInput, me: string): Promise<string | null> {
  const target = targetOf(row);
  let note: string | null = null;

  if (input.visit_client_id) {
    const { error } = await supabase.from('sales_visits').update({ prospect_id: target }).eq('client_id', input.visit_client_id).eq('associate_id', me).is('prospect_id', null);
    if (error) throw error;
  }

  const wanted = input.follow_up;
  if (!wanted) return null;
  const { data: prospect, error: readErr } = await supabase.from('prospects').select('id, stage, phone, email, street, home_key').eq('id', target).maybeSingle();
  if (readErr) throw readErr;
  if (!prospect) return null;
  // An existing customer is followed up as a customer, not by the field team
  if (prospect.stage === 'customer') return null;
  // Against the day it was saved on the phone, so a follow-up queued offline still counts
  const today = texasDate(visitTime(input.recorded_at));
  if (wanted.date < today || wanted.date > addDaysToDate(today, FOLLOW_UP_MAX_DAYS)) {
    note = `No follow-up set: choose a day in the next ${FOLLOW_UP_MAX_DAYS} days.`;
  } else if (prospect.stage === 'do_not_contact' || (await suppressed(supabase, prospect.phone, prospect.email, prospect.home_key))) {
    note = 'No follow-up set: this person is not to be contacted.';
  } else if (wanted.channel === 'visit' ? !prospect.street : !(prospect[wanted.channel] && (await hasConsent(supabase, target, wanted.channel)))) {
    note = wanted.channel === 'visit' ? 'No follow-up set: there’s no address for a visit.' : 'No follow-up set: they didn’t agree to that.';
  }
  if (note) return note;

  // 9 AM Dallas on the chosen day; the phone's client_id makes it once only
  const dueAt = new Date(Date.parse(texasDayStartUtc(wanted.date)) + 9 * 3_600_000).toISOString();
  const { error } = await supabase.from('follow_ups').insert({ client_id: input.client_id, prospect_id: target, owner_id: me, due_at: dueAt, channel: wanted.channel, status: 'open' });
  if (error && error.code !== '23505') throw error;
  // Also on a re-send (23505: this client_id's follow-up is there), in case the stage didn't move
  if (prospect.stage === 'new' || prospect.stage === 'contacted') {
    const { error: stageErr } = await supabase.from('prospects').update({ stage: 'follow_up', updated_at: new Date().toISOString() }).eq('id', target);
    if (stageErr) throw stageErr;
  }
  return null;
}

async function alreadySaved(supabase: Admin, input: ProspectInput, me: string, phone: string | null, key: string | null) {
  const { data, error } = await supabase.from('prospects').select(SAVED_COLUMNS).eq('client_id', input.client_id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  // Another associate's client_id: refused, without saying whose it is
  if (data.owner_id !== me) return NextResponse.json({ error: 'This prospect couldn’t be saved.' }, { status: 409 });
  // Whatever the first try didn't finish
  await ensureConsent(supabase, data, input, phone, me);
  await fillMerged(supabase, data, input, phone, key);
  const note = await finish(supabase, data, input, me);
  return NextResponse.json({ saved: true, already: true, notice: noticeFor(data, note) });
}

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-prospects', max: 60 });
    if (guard.error) return guard.error;
    const parsed = ProspectSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Check the name, and give a mobile number or an email.' }, { status: 400 });
    const input = parsed.data;
    const phone = input.phone ? toE164(input.phone) : null;
    if (input.phone && !phone) return NextResponse.json({ error: 'That mobile number doesn’t look right.' }, { status: 400 });
    const key = input.street && input.zip ? homeKey({ street: input.street, unit: input.unit, zip: input.zip }) : null;
    if (input.street && (!key || !isUsableHomeKey(key))) return NextResponse.json({ error: 'Add the house number, street and ZIP.' }, { status: 400 });
    if (input.follow_up && !followUpChannels({ ...input, phone }).includes(input.follow_up.channel)) {
      // The form only offers the channels they agreed to; this is a tampered or stale form
      input.follow_up = null;
    }
    if (!isSalesDbConfigured()) return NextResponse.json({ saved: true, mock: true, notice: 'Prospect saved.' });

    const supabase = createAdminClient();
    const me = guard.caller.id;
    // Queued under another login on this phone: it waits there for its own associate
    if (input.owner_id && input.owner_id !== me) return NextResponse.json({ error: 'Signed in as someone else.' }, { status: 401 });
    const repeat = await alreadySaved(supabase, input, me, phone, key);
    if (repeat) return repeat;

    const today = texasDate();
    const [customerId, match, isSuppressed, { data: zipRow }, { data: plans }, { data: myCodes }, settings] = await Promise.all([
      findCustomer(supabase, phone, input.email),
      findProspect(supabase, me, phone, input.email, key),
      suppressed(supabase, phone, input.email, key),
      input.zip ? supabase.from('territory_zips').select('territory_id').eq('zip', input.zip).maybeSingle() : Promise.resolve({ data: null }),
      supabase.from('sales_assignments').select('rep_code').eq('associate_id', me).eq('assignment_date', today),
      supabase.from('reps').select('code').eq('login_customer_id', me).eq('active', true).order('code').limit(5),
      getSalesSwitch(supabase),
    ]);
    const repCode = (plans || []).find((p) => p.rep_code)?.rep_code ?? myCodes?.[0]?.code ?? null;
    const now = new Date().toISOString();

    // The associate's own prospect (same phone or email, nothing contradicting): merged into it at
    // once. Otherwise a customer, the do-not-contact list, or a new prospect, flagged when it
    // matches one already there.
    const ownMatch = !customerId ? match.merge : null;
    const stage = customerId ? 'customer' : isSuppressed ? 'do_not_contact' : 'new';
    const { data: row, error } = await supabase
      .from('prospects')
      .insert({
        client_id: input.client_id,
        full_name: input.full_name,
        phone,
        email: input.email,
        street: input.street,
        unit: input.unit,
        zip: input.zip,
        state: input.zip ? 'TX' : null,
        home_key: key,
        territory_id: zipRow?.territory_id ?? null,
        stage,
        interest: input.interest ?? null,
        source: input.source,
        owner_id: me,
        rep_code: repCode,
        customer_id: customerId,
        duplicate_of: ownMatch?.id ?? (customerId ? null : match.flag?.id ?? null),
        merged_at: ownMatch ? now : null,
        is_test: settings.mode === 'field_test',
      })
      .select(SAVED_COLUMNS)
      .single();
    if (error) {
      // Two copies arrived at once: the other one was saved
      if (error.code === '23505') return (await alreadySaved(supabase, input, me, phone, key)) ?? NextResponse.json({ saved: true, already: true, notice: 'Prospect saved.' });
      throw error;
    }

    // Consent straight after, in one insert (all or nothing). If it fails, the prospect is removed
    // so the phone's re-send starts clean; if even that fails, the re-send writes the consent.
    const consent = consentRows(row, input, phone, me);
    if (consent.length) {
      const { error: consentErr } = await supabase.from('consent_records').insert(consent);
      if (consentErr) {
        await supabase.from('prospects').delete().eq('id', row.id);
        throw consentErr;
      }
    }
    await fillMerged(supabase, row, input, phone, key);

    const note = await finish(supabase, row, input, me);
    return NextResponse.json({ saved: true, id: row.merged_at ? undefined : row.id, notice: noticeFor(row, note) });
  } catch (err: unknown) {
    return apiError('api/field/prospects', err, 500);
  }
}
