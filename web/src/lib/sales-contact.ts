import type { createAdminClient } from '@/lib/supabase/admin';
import { CONSENT_VERSION, FOLLOW_UP_MAX_DAYS, type FollowUpChannel } from '@/lib/sales-prospects';
import { addDaysToDate, texasDayStartUtc } from '@/lib/texas-time';

/**
 * Who may be contacted, and how (docs/phase-2/consent-and-privacy.md, data-model.md
 * "follow_ups", AT-3, AT-5). Server only. One set of rules for every place a follow-up is
 * scheduled or shown:
 *   - a call or an email needs the person's current consent for it (the newest consent row for
 *     that channel) and a number or address; a return visit needs an address;
 *   - nobody on the do-not-contact list (phone, email or address) and no prospect at stage
 *     "do not contact" is ever scheduled or shown;
 *   - an existing customer is followed up as a customer, not by the field team.
 */
type Admin = ReturnType<typeof createAdminClient>;

export interface ContactSubject {
  id: string;
  stage: string;
  phone: string | null;
  email: string | null;
  street: string | null;
  home_key: string | null;
  /** Their details were deleted (a privacy request): nothing can be done with the record any more */
  erased_at?: string | null;
}
/** What an associate sees when something they did offline arrives after that. */
export const ERASED_NOTE = 'This person’s details were deleted at their request or for age, so this wasn’t saved. If they asked not to be contacted, tell the office.';
export type CurrentConsent = { phone: boolean; email: boolean };
export const SUBJECT_COLUMNS = 'id, stage, phone, email, street, home_key, erased_at';

const CHUNK = 100;
const chunks = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, i * CHUNK + CHUNK));

/** The current consent per prospect and channel: the newest row (rows are only ever added). */
export async function currentConsent(supabase: Admin, ids: string[]): Promise<Map<string, CurrentConsent>> {
  const out = new Map<string, CurrentConsent>(ids.map((id) => [id, { phone: false, email: false }]));
  const parts = await Promise.all(
    chunks([...new Set(ids)]).map((part) =>
      supabase.from('consent_records').select('prospect_id, channel, granted, created_at').in('prospect_id', part).order('created_at', { ascending: false }).limit(1000)
    )
  );
  const seen = new Set<string>();
  for (const r of parts) {
    if (r.error) throw r.error;
    for (const c of r.data || []) {
      const key = `${c.prospect_id}:${c.channel}`;
      if (seen.has(key) || !c.prospect_id || (c.channel !== 'phone' && c.channel !== 'email')) continue;
      // Newest first within a chunk; a prospect's rows are all in the same chunk
      seen.add(key);
      out.get(c.prospect_id)![c.channel] = c.granted;
    }
  }
  return out;
}

/** The prospects whose phone, email or address is on the do-not-contact list. */
export async function suppressedIds(supabase: Admin, subjects: ContactSubject[]): Promise<Set<string>> {
  const wanted = new Map<string, string[]>();
  const add = (kind: string, value: string | null, id: string) => {
    if (!value) return;
    const key = `${kind}:${value}`;
    wanted.set(key, [...(wanted.get(key) ?? []), id]);
  };
  for (const s of subjects) {
    add('phone', s.phone, s.id);
    add('email', s.email, s.id);
    add('address', s.home_key, s.id);
  }
  const values = [...new Set([...wanted.keys()].map((k) => k.slice(k.indexOf(':') + 1)))];
  const out = new Set<string>();
  const parts = await Promise.all(chunks(values).map((part) => supabase.from('contact_suppressions').select('kind, value').in('value', part).limit(1000)));
  for (const r of parts) {
    if (r.error) throw r.error;
    for (const s of r.data || []) for (const id of wanted.get(`${s.kind}:${s.value}`) ?? []) out.add(id);
  }
  return out;
}

/** Why a follow-up by `channel` can't be used for this person now, or null when it can. */
export function followUpBlock(subject: ContactSubject, channel: string, consent: CurrentConsent | undefined, isSuppressed: boolean): string | null {
  if (subject.stage === 'customer') return 'customer';
  if (subject.stage === 'do_not_contact' || isSuppressed) return 'do_not_contact';
  if (channel === 'visit') return subject.street ? null : 'no_address';
  if (channel === 'phone') return subject.phone && consent?.phone ? null : 'no_consent';
  if (channel === 'email') return subject.email && consent?.email ? null : 'no_consent';
  return 'no_consent';
}

const BLOCK_NOTES: Record<string, string | null> = {
  customer: null,
  do_not_contact: 'No follow-up set: this person is not to be contacted.',
  no_address: 'No follow-up set: there’s no address for a visit.',
  no_consent: 'No follow-up set: they didn’t agree to that.',
};

/** 9 AM Dallas on a day. */
export const followUpDueAt = (date: string) => new Date(Date.parse(texasDayStartUtc(date)) + 9 * 3_600_000).toISOString();

/**
 * Schedules a follow-up, once per client_id (a re-send is harmless), if the rules allow it.
 * `today` is the day the associate asked on (the phone's day, for a request queued offline).
 * Returns a note for the associate when it isn't set, or null. A prospect at New or Contacted
 * moves to Follow-up, also on a re-send.
 */
export async function scheduleFollowUp(
  supabase: Admin,
  { clientId, prospectId, ownerId, date, channel, today }: { clientId: string; prospectId: string; ownerId: string; date: string; channel: FollowUpChannel; today: string }
): Promise<string | null> {
  const { data: subject, error: readErr } = await supabase.from('prospects').select(SUBJECT_COLUMNS).eq('id', prospectId).maybeSingle();
  if (readErr) throw readErr;
  if (!subject) return null;
  if (subject.erased_at) return ERASED_NOTE;
  if (subject.stage === 'customer') return null;
  if (date < today || date > addDaysToDate(today, FOLLOW_UP_MAX_DAYS)) return `No follow-up set: choose a day in the next ${FOLLOW_UP_MAX_DAYS} days.`;
  const [consent, blocked] = await Promise.all([currentConsent(supabase, [subject.id]), suppressedIds(supabase, [subject])]);
  const block = followUpBlock(subject, channel, consent.get(subject.id), blocked.has(subject.id));
  if (block) return BLOCK_NOTES[block];

  const { error } = await supabase.from('follow_ups').insert({ client_id: clientId, prospect_id: subject.id, owner_id: ownerId, due_at: followUpDueAt(date), channel, status: 'open' });
  if (error && error.code !== '23505') throw error;
  if (subject.stage === 'new' || subject.stage === 'contacted') {
    const { error: stageErr } = await supabase.from('prospects').update({ stage: 'follow_up', updated_at: new Date().toISOString() }).eq('id', subject.id);
    if (stageErr) throw stageErr;
  }
  return null;
}

/** Closes every open follow-up of a prospect (not interested, do not contact). */
export async function cancelOpenFollowUps(supabase: Admin, prospectId: string, outcome: string) {
  const { error } = await supabase
    .from('follow_ups')
    .update({ status: 'cancelled', outcome, completed_at: new Date().toISOString() })
    .eq('prospect_id', prospectId)
    .eq('status', 'open');
  if (error) throw error;
}

/**
 * "Do not contact" (consent-and-privacy.md "Opting out"): a withdrawal on every channel they can
 * be reached on, a suppression for their phone, email and address, the stage, and every open
 * follow-up cancelled. Safe to repeat: once the stage is "do not contact", no second withdrawal
 * is recorded, and the rest is written again only where it's missing.
 */
export async function markDoNotContact(supabase: Admin, subject: ContactSubject, by: { id: string; method: 'in_person' | 'staff'; source: string }) {
  if (subject.stage !== 'do_not_contact') {
    const withdrawals = [
      subject.phone ? 'phone' : null,
      subject.phone ? 'sms' : null,
      subject.email ? 'email' : null,
    ]
      .filter((c): c is string => c !== null)
      .map((channel) => ({ prospect_id: subject.id, channel, granted: false, purpose: 'marketing', wording_version: CONSENT_VERSION, method: by.method, captured_by: by.id }));
    if (withdrawals.length) {
      const { error } = await supabase.from('consent_records').insert(withdrawals);
      if (error) throw error;
    }
  }
  // Records merged into this one are the same person: a number the merge didn't carry over counts too
  const { data: merged, error: mergedErr } = await supabase.from('prospects').select('phone, email, home_key').eq('duplicate_of', subject.id).not('merged_at', 'is', null).limit(100);
  if (mergedErr) throw mergedErr;
  const known = new Map<string, { kind: string; value: string; reason: string }>();
  for (const s of [subject, ...(merged || [])]) {
    if (s.phone) known.set(`phone:${s.phone}`, { kind: 'phone', value: s.phone, reason: 'opt_out' });
    if (s.email) known.set(`email:${s.email}`, { kind: 'email', value: s.email, reason: 'opt_out' });
    if (s.home_key) known.set(`address:${s.home_key}`, { kind: 'address', value: s.home_key, reason: 'do_not_knock' });
  }
  const suppressions = [...known.values()];
  for (const s of suppressions) {
    const { error } = await supabase.from('contact_suppressions').insert({ ...s, source: by.source, created_by: by.id });
    if (error && error.code !== '23505') throw error;
  }
  await cancelOpenFollowUps(supabase, subject.id, 'do_not_contact');
  if (subject.stage !== 'do_not_contact' && subject.stage !== 'customer') {
    const { error } = await supabase.from('prospects').update({ stage: 'do_not_contact', updated_at: new Date().toISOString() }).eq('id', subject.id);
    if (error) throw error;
  }
}

/**
 * Whether a prospect used to be this associate's: they took its consent, one of their own records
 * was merged into it, or a manager moved it from them (the audit log has who it was moved from).
 */
async function wasTheirs(supabase: Admin, prospectId: string, me: string): Promise<boolean> {
  const { data: merged, error } = await supabase.from('prospects').select('id, owner_id').eq('duplicate_of', prospectId).not('merged_at', 'is', null).limit(100);
  if (error) throw error;
  if ((merged || []).some((m) => m.owner_id === me)) return true;
  // The record itself and any merged into it: theirs may have been passed on before it was merged
  const ids = [prospectId, ...(merged || []).map((m) => m.id)];
  const [consent, moved] = await Promise.all([
    supabase.from('consent_records').select('id').in('prospect_id', ids).eq('captured_by', me).limit(1),
    supabase.from('admin_audit_logs').select('details').eq('target_type', 'prospect').in('target_id', ids).in('action', ['sales.follow_up.reassign', 'sales.prospect.merge']).limit(200),
  ]);
  for (const r of [consent, moved]) if (r.error) throw r.error;
  if (consent.data?.length) return true;
  return (moved.data || []).some((a) => (a.details as { from?: unknown } | null)?.from === me);
}

/**
 * "Do not contact" from an associate for a prospect that has since been passed on or merged (it
 * waited on their phone with no signal, say): it still counts, on the record that's in use, and
 * covers the details of the ones merged into it. Returns false when the
 * prospect was never theirs, and 'erased' when the details are gone; both change nothing.
 */
export async function lateDoNotContact(supabase: Admin, prospectId: string, me: string, source: string): Promise<boolean | 'erased'> {
  const read = async (id: string) => {
    const { data, error } = await supabase.from('prospects').select(`${SUBJECT_COLUMNS}, owner_id, merged_at, duplicate_of`).eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  };
  const subject = await read(prospectId);
  if (!subject) return false;
  if (subject.owner_id !== me && !(await wasTheirs(supabase, subject.id, me))) return false;
  const kept = subject.merged_at && subject.duplicate_of ? await read(subject.duplicate_of) : null;
  // Erased since: there's nothing left to put on the list
  if ((kept ?? subject).erased_at) return 'erased';
  await markDoNotContact(supabase, kept ?? subject, { id: me, method: 'in_person', source });
  return true;
}

/** Overdue follow-ups older than this aren't listed (the associate missed them; the manager can see the prospect). */
export const OVERDUE_LISTED_DAYS = 60;

export interface OpenFollowUp {
  id: string;
  prospect_id: string;
  owner_id: string | null;
  due_at: string;
  channel: string;
  created_at: string;
  prospect: ContactSubject & { full_name: string; unit: string | null; zip: string | null; interest: string | null; owner_id: string | null };
}

/**
 * Open follow-ups due before `until`, for one associate or the whole team, with their prospect.
 * Only the ones that may still be used are returned (AT-5): nobody on the do-not-contact list,
 * no customer, and a call or email only while the person's consent for it stands. Overdue ones
 * from more than 60 days ago aren't listed. The ones that can never be used are closed on the way,
 * unless `close` is false (a report only reads).
 */
export async function openFollowUps(
  supabase: Admin,
  { ownerId, until, since = new Date(Date.now() - OVERDUE_LISTED_DAYS * 86_400_000).toISOString(), limit = 1000, close = true }: { ownerId?: string; until: string; since?: string; limit?: number; close?: boolean }
): Promise<{ rows: OpenFollowUp[]; limited: boolean }> {
  let query = supabase
    .from('follow_ups')
    .select('id, prospect_id, owner_id, due_at, channel, created_at')
    .eq('status', 'open')
    .gte('due_at', since)
    .lt('due_at', until)
    .order('due_at', { ascending: true })
    .limit(limit);
  if (ownerId) query = query.eq('owner_id', ownerId);
  const { data, error } = await query;
  if (error) throw error;
  const list = data || [];
  const ids = [...new Set(list.map((f) => f.prospect_id))];
  const parts = await Promise.all(
    chunks(ids).map((part) => supabase.from('prospects').select(`${SUBJECT_COLUMNS}, full_name, unit, zip, interest, owner_id, merged_at`).in('id', part).limit(1000))
  );
  const prospects = new Map<string, OpenFollowUp['prospect'] & { merged_at: string | null }>();
  for (const r of parts) {
    if (r.error) throw r.error;
    for (const p of r.data || []) prospects.set(p.id, p);
  }
  const subjects = [...prospects.values()].filter((p) => !p.merged_at);
  const [consent, blocked] = await Promise.all([currentConsent(supabase, subjects.map((p) => p.id)), suppressedIds(supabase, subjects)]);
  const rows: OpenFollowUp[] = [];
  const closed: string[] = [];
  for (const f of list) {
    const p = prospects.get(f.prospect_id);
    if (!p || p.merged_at) {
      closed.push(f.id);
      continue;
    }
    const block = followUpBlock(p, f.channel, consent.get(p.id), blocked.has(p.id));
    // Not to be contacted, or now a customer: closed for good, so they never pile up. Missing
    // consent or address could still change, so those wait (hidden).
    if (block === 'do_not_contact' || block === 'customer') closed.push(f.id);
    if (block) continue;
    const { merged_at: _merged, ...prospect } = p;
    void _merged;
    rows.push({ ...f, prospect });
  }
  for (const part of close ? chunks(closed) : []) {
    const { error: closeErr } = await supabase.from('follow_ups').update({ status: 'cancelled', outcome: 'not_contactable', completed_at: new Date().toISOString() }).in('id', part).eq('status', 'open');
    if (closeErr) throw closeErr;
  }
  return { rows, limited: list.length === limit };
}
