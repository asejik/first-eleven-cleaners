import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { ProspectSchema, followUpChannels, joinInterests, type ProspectInput } from '@/lib/sales-prospects';
import { currentConsent, scheduleFollowUp, suppressedIds } from '@/lib/sales-contact';
import { isUsableHomeKey, visitTime } from '@/lib/field-visits';
import { getSalesSwitch } from '@/lib/sales-switch';
import { homeKey } from '@/lib/home-key';
import { toE164 } from '@/lib/phone';
import { texasDate } from '@/lib/texas-time';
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
type Saved = { id: string; owner_id: string | null; stage: string; duplicate_of: string | null; merged_at: string | null; merged_by: string | null; created_at: string; erased_at: string | null };
const SAVED_COLUMNS = 'id, owner_id, stage, duplicate_of, merged_at, merged_by, created_at, erased_at';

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

/**
 * The consent records for one save: one per channel the person can be reached on, ticked or not.
 * Added to the associate's own prospect, only the ticks: an unticked box on a second visit doesn't
 * withdraw consent given before (withdrawing is its own, explicit step). The wording version is
 * the one on the phone's screen: a prospect saved offline can arrive after the wording changed.
 */
function consentRows(row: Saved, input: ProspectInput, phone: string | null, me: string) {
  const merged = Boolean(row.merged_at);
  return [phone ? { channel: 'phone' as const, granted: input.consent.phone } : null, input.email ? { channel: 'email' as const, granted: input.consent.email } : null]
    .filter((c): c is { channel: 'phone' | 'email'; granted: boolean } => c !== null)
    .filter((c) => !merged || c.granted)
    .map((c) => ({ prospect_id: targetOf(row), channel: c.channel, granted: c.granted, purpose: 'marketing', wording_version: input.consent_version, method: 'in_person', captured_by: me }));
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
  // What they're interested in adds up: a second entry can tick something new
  const interests = joinInterests([existing.interest, input.interest].filter(Boolean).join(','));
  if (interests !== (existing.interest ?? null)) fill.interest = interests;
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
  if (input.visit_client_id) {
    const { error } = await supabase.from('sales_visits').update({ prospect_id: target }).eq('client_id', input.visit_client_id).eq('associate_id', me).is('prospect_id', null);
    if (error) throw error;
  }

  const wanted = input.follow_up;
  if (!wanted) return null;
  // Against the day it was saved on the phone, so a follow-up queued offline still counts
  return scheduleFollowUp(supabase, { clientId: input.client_id, prospectId: target, ownerId: me, date: wanted.date, channel: wanted.channel, today: texasDate(visitTime(input.recorded_at)) });
}

/** The prospect a repeat was added to is still this associate's own, and not merged away since. */
async function stillMine(supabase: Admin, id: string | null, me: string): Promise<boolean> {
  if (!id) return false;
  const { data, error } = await supabase.from('prospects').select('owner_id, merged_at').eq('id', id).maybeSingle();
  if (error) throw error;
  return data?.owner_id === me && !data.merged_at;
}

/**
 * The match was merged away by a manager while this one was being saved: it's flagged against the
 * record that was kept instead, as its own prospect (never added to a record that's gone).
 */
async function followMerge(supabase: Admin, row: Saved): Promise<Saved> {
  if (!row.duplicate_of) return row;
  const { data: match, error } = await supabase.from('prospects').select('merged_at, duplicate_of').eq('id', row.duplicate_of).maybeSingle();
  if (error) throw error;
  if (!match?.merged_at) return row;
  const { data, error: moveErr } = await supabase.from('prospects').update({ duplicate_of: match.duplicate_of, merged_at: null }).eq('id', row.id).select(SAVED_COLUMNS).single();
  if (moveErr) throw moveErr;
  return data;
}

async function alreadySaved(supabase: Admin, input: ProspectInput, me: string, phone: string | null, key: string | null) {
  const { data, error } = await supabase.from('prospects').select(SAVED_COLUMNS).eq('client_id', input.client_id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  // Another associate's client_id: refused, without saying whose it is
  if (data.owner_id !== me) return NextResponse.json({ error: 'This prospect couldn’t be saved.' }, { status: 409 });
  // Erased since (a privacy request): nothing is added to it, and the phone can forget it
  if (data.erased_at) return NextResponse.json({ saved: true, already: true, notice: 'Prospect saved.' });
  // Merged by a manager since, or added to a prospect that was then merged or passed on: the
  // record in use may be someone else's, so nothing is added to it, and the associate isn't told
  if (data.merged_at && (data.merged_by || !(await stillMine(supabase, data.duplicate_of, me)))) return NextResponse.json({ saved: true, already: true, notice: 'Prospect saved.' });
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
    const { data: inserted, error } = await supabase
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

    const row = await followMerge(supabase, inserted);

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

/**
 * GET: the associate's own prospects (screens.md "Prospects"), never anyone else's (AT-12).
 * With ?id=, one of them with its consent per channel and its follow-ups; with ?q=, a search by
 * name, phone, email or street (run in the database, so older ones are found too).
 */
const safeSearch = (q: string) => q.replace(/[^\p{L}\p{N} @.'-]/gu, ' ').replace(/\s+/g, ' ').trim();
const LIST_LIMIT = 200;

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-prospects-get' });
    if (guard.error) return guard.error;
    const params = new URL(request.url).searchParams;
    const id = params.get('id');
    if (!isSalesDbConfigured()) return id ? NextResponse.json({ error: 'Not found.' }, { status: 404 }) : NextResponse.json({ prospects: [], limited: false });
    const supabase = createAdminClient();
    const me = guard.caller.id;

    if (id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
      const { data: p, error } = await supabase
        .from('prospects')
        .select('id, full_name, phone, email, street, unit, zip, home_key, stage, interest, created_at, owner_id, merged_at, erased_at')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      // Someone else's, merged away or erased: the same answer as a missing one
      if (!p || p.owner_id !== me || p.merged_at || p.erased_at) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
      const [consent, followUps, isSuppressed] = await Promise.all([
        currentConsent(supabase, [p.id]),
        supabase.from('follow_ups').select('id, due_at, channel, status, outcome, completed_at').eq('prospect_id', p.id).order('due_at', { ascending: false }).limit(20),
        suppressedIds(supabase, [p]),
      ]);
      if (followUps.error) throw followUps.error;
      const { owner_id: _o, merged_at: _m, home_key: _k, erased_at: _e, ...prospect } = p;
      void _o;
      void _e;
      void _m;
      void _k;
      return NextResponse.json({
        prospect: { ...prospect, consent: consent.get(p.id), do_not_contact: p.stage === 'do_not_contact' || isSuppressed.has(p.id) },
        followUps: followUps.data || [],
        today: texasDate(),
      });
    }

    const q = safeSearch((params.get('q') || '').slice(0, 100));
    let query = supabase
      .from('prospects')
      .select('id, full_name, stage, phone, email, street, unit, zip, home_key, created_at')
      .eq('owner_id', me)
      .is('merged_at', null)
      .is('erased_at', null)
      .order('created_at', { ascending: false })
      .limit(LIST_LIMIT);
    if (q) {
      const digits = q.replace(/\D/g, '');
      const like = `"%${q}%"`;
      const clauses = [`full_name.ilike.${like}`, `email.ilike.${like.toLowerCase()}`, `street.ilike.${like}`];
      if (digits.length >= 3) clauses.push(`phone.ilike."%${digits}%"`);
      query = query.or(clauses.join(','));
    }
    const { data, error } = await query;
    if (error) throw error;
    const rows = data || [];
    const ids = rows.map((p) => p.id);
    const suppressedRows = await suppressedIds(supabase, rows);
    const next = new Map<string, { due_at: string; channel: string }>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data: f, error: fErr } = await supabase
        .from('follow_ups')
        .select('prospect_id, due_at, channel')
        .in('prospect_id', ids.slice(i, i + 100))
        .eq('status', 'open')
        .eq('owner_id', me)
        .order('due_at', { ascending: true })
        .limit(1000);
      if (fErr) throw fErr;
      for (const x of f || []) if (!next.has(x.prospect_id)) next.set(x.prospect_id, { due_at: x.due_at, channel: x.channel });
    }
    return NextResponse.json({
      limited: rows.length === LIST_LIMIT,
      prospects: rows.map((p) => ({
        id: p.id,
        full_name: p.full_name,
        stage: p.stage,
        street: p.street,
        unit: p.unit,
        zip: p.zip,
        created_at: p.created_at,
        do_not_contact: p.stage === 'do_not_contact' || suppressedRows.has(p.id),
        next_follow_up: next.get(p.id) ?? null,
      })),
    });
  } catch (err: unknown) {
    return apiError('api/field/prospects', err, 500);
  }
}
