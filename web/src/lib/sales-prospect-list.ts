import type { createAdminClient } from '@/lib/supabase/admin';
import { allRows } from '@/lib/supabase/all-rows';
import { csvLine } from '@/lib/csv';
import { suppressedIds } from '@/lib/sales-contact';
import { FOLLOW_UP_CHANNELS, PROSPECT_STAGES, interestLabel, stageLabel } from '@/lib/sales-prospects';
import { texasDate } from '@/lib/texas-time';

/**
 * The team's prospects, for the Prospects tab and its CSV (docs/phase-2/screens.md "Prospects",
 * AT-3, AT-4). Server only, sales managers and the owner. Both use the same search and filters,
 * so the file holds what the screen shows, without the screen's limit. Merged records and erased
 * people are left out. The search runs in the database (name, email, street, phone digits); consent and
 * follow-ups are read in chunks, under the 1,000-row limit per request.
 */
type Admin = ReturnType<typeof createAdminClient>;

export const PROSPECT_LIST_LIMIT = 500;
const CHUNK = 100;
/** Chunks read at the same time: an export of thousands doesn't flood the database. */
const PARALLEL = 5;
const COLUMNS =
  'id, full_name, phone, email, street, unit, zip, home_key, territory_id, stage, interest, source, owner_id, rep_code, customer_id, duplicate_of, is_test, created_at' as const;

/** Only letters, digits and a few marks reach the filter: nothing that could change its meaning. */
const safeSearch = (q: string) => q.replace(/[^\p{L}\p{N} @.'-]/gu, ' ').replace(/\s+/g, ' ').trim();
const STAGE_KEYS = new Set<string>(PROSPECT_STAGES.map((s) => s.key));

export interface ProspectFilters {
  q: string;
  stage: string;
  duplicates: boolean;
}

export function prospectFilters(params: URLSearchParams): ProspectFilters {
  const stage = params.get('stage') || '';
  return { q: safeSearch((params.get('q') || '').slice(0, 100)), stage: STAGE_KEYS.has(stage) ? stage : '', duplicates: params.get('duplicates') === '1' };
}

/** One page of matching prospects, the newest first (the id settles ties, so pages never overlap). */
async function readPage(supabase: Admin, f: ProspectFilters, from: number, to: number) {
  let query = supabase.from('prospects').select(COLUMNS).is('merged_at', null).is('erased_at', null).order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to);
  if (f.stage) query = query.eq('stage', f.stage);
  if (f.duplicates) query = query.not('duplicate_of', 'is', null);
  if (f.q) {
    const digits = f.q.replace(/\D/g, '');
    const like = `"%${f.q}%"`;
    const clauses = [`full_name.ilike.${like}`, `email.ilike.${like.toLowerCase()}`, `street.ilike.${like}`];
    if (digits.length >= 3) clauses.push(`phone.ilike."%${digits}%"`);
    query = query.or(clauses.join(','));
  }
  return query;
}
type Row = NonNullable<Awaited<ReturnType<typeof readPage>>['data']>[number];

async function inChunks<T>(ids: string[], read: (part: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) => ids.slice(i * CHUNK, i * CHUNK + CHUNK));
  const out: T[] = [];
  for (let i = 0; i < parts.length; i += PARALLEL) {
    for (const r of await Promise.all(parts.slice(i, i + PARALLEL).map(read))) {
      if (r.error) throw r.error;
      out.push(...(r.data ?? []));
    }
  }
  return out;
}

export interface ConsentAnswer {
  granted: boolean;
  version: string;
  at: string;
}

/** The associate's name, the current consent (the newest record per channel) and the next open follow-up. */
export async function withDetails(supabase: Admin, rows: Row[]) {
  const ids = rows.map((p) => p.id);
  const owners = [...new Set(rows.map((p) => p.owner_id).filter((id): id is string => Boolean(id)))];
  const [consent, followUps, people] = await Promise.all([
    inChunks(ids, (part) => supabase.from('consent_records').select('prospect_id, channel, granted, wording_version, created_at').in('prospect_id', part).order('created_at', { ascending: false }).limit(1000)),
    inChunks(ids, (part) => supabase.from('follow_ups').select('prospect_id, due_at, channel').in('prospect_id', part).eq('status', 'open').order('due_at', { ascending: true }).limit(1000)),
    inChunks(owners, (part) => supabase.from('customers').select('id, full_name').in('id', part)),
  ]);
  // A prospect's rows are all in the same chunk, in order: the first one seen is the one wanted
  const latest = new Map<string, ConsentAnswer>();
  for (const c of consent) {
    const k = `${c.prospect_id}|${c.channel}`;
    if (!latest.has(k)) latest.set(k, { granted: c.granted, version: c.wording_version, at: c.created_at });
  }
  const next = new Map<string, { due_at: string; channel: string }>();
  for (const f of followUps) if (!next.has(f.prospect_id)) next.set(f.prospect_id, { due_at: f.due_at, channel: f.channel });
  const names = new Map(people.map((p) => [p.id, p.full_name]));
  return rows.map(({ home_key: _key, ...p }) => {
    void _key;
    return {
      ...p,
      owner_name: p.owner_id ? names.get(p.owner_id) ?? 'Unknown' : '—',
      duplicate: Boolean(p.duplicate_of),
      consent: { phone: latest.get(`${p.id}|phone`) ?? null, email: latest.get(`${p.id}|email`) ?? null },
      next_follow_up: next.get(p.id) ?? null,
    };
  });
}

/** For the screen: the newest 500 that match. */
export async function listProspects(supabase: Admin, filters: ProspectFilters) {
  const { data, error } = await readPage(supabase, filters, 0, PROSPECT_LIST_LIMIT - 1);
  if (error) throw error;
  const rows = data ?? [];
  return { prospects: await withDetails(supabase, rows), limited: rows.length === PROSPECT_LIST_LIMIT };
}

const CSV_HEAD = [
  'Name', 'Phone', 'Email', 'Street', 'Unit', 'ZIP', 'Territory', 'Stage', 'Do not contact', 'Interest', 'May call', 'May email',
  'Associate', 'Rep code', 'Next follow-up', 'Follow-up by', 'Possible duplicate', 'Field test', 'Added',
];
/** (972) 555-0100: a leading + would be read as a formula. */
const plainPhone = (e164: string | null) => (e164 ? e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3').replace(/^\+/, '') : '');
const answer = (c: ConsentAnswer | null) => (c ? (c.granted ? 'Yes' : 'No') : 'Not asked');

/**
 * Every matching prospect as a spreadsheet. Someone not to be contacted is listed without their
 * phone or email, so the file can't be used to contact them by mistake. Starts with a byte-order
 * mark, so Excel reads accented names correctly.
 */
export async function prospectsCsv(supabase: Admin, filters: ProspectFilters): Promise<{ csv: string; count: number }> {
  const rows = await allRows<Row>((from, to) => readPage(supabase, filters, from, to));
  const blocked = new Set<string>();
  for (let i = 0; i < rows.length; i += 1000) for (const id of await suppressedIds(supabase, rows.slice(i, i + 1000))) blocked.add(id);
  const lines = (await withDetails(supabase, rows)).map((p) => {
    const dnc = p.stage === 'do_not_contact' || blocked.has(p.id);
    return csvLine([
      p.full_name,
      dnc ? '' : plainPhone(p.phone),
      dnc ? '' : p.email ?? '',
      p.street ?? '',
      p.unit ?? '',
      p.zip ?? '',
      p.territory_id ?? '',
      stageLabel(p.stage),
      dnc ? 'Yes' : 'No',
      interestLabel(p.interest),
      dnc ? 'No' : answer(p.consent.phone),
      dnc ? 'No' : answer(p.consent.email),
      p.owner_id ? p.owner_name : '',
      p.rep_code ?? '',
      p.next_follow_up && !dnc ? texasDate(p.next_follow_up.due_at) : '',
      p.next_follow_up && !dnc ? FOLLOW_UP_CHANNELS.find((c) => c.key === p.next_follow_up!.channel)?.label ?? p.next_follow_up.channel : '',
      p.duplicate ? 'Yes' : 'No',
      p.is_test ? 'Yes' : 'No',
      texasDate(p.created_at),
    ]);
  });
  return { csv: `\uFEFF${[csvLine(CSV_HEAD), ...lines].join('\r\n')}\r\n`, count: rows.length };
}
