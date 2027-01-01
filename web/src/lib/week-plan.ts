import { z } from 'zod';
import { parseTable } from '@/lib/door-lists';
import type { AssignmentInput } from '@/lib/sales-assignments';

/**
 * Plan a week by block (client 2027-01-01, door lists part 3 of 4): the manager pastes one row
 * per associate per day (day, associate, area, blocks, targets, note) or uploads it as a CSV.
 * Browser-safe: the same rules read the paste on the screen and check it again on the server.
 */
export const PLAN_IMPORT_MAX = 300;
export const PLAN_COLUMNS = ['day', 'associate', 'area', 'blocks', 'doors', 'prospects', 'bookings', 'note'] as const;
export const DEFAULT_TARGETS = { doors: 40, prospects: 5, bookings: 1 };
const MAX_BLOCKS = 200;

/** "1-3, 7" as [1, 2, 3, 7]. Blank is no blocks (the whole area). Null when it can't be read. */
export function parseBlocks(text: string): number[] | null {
  // "1 - 3" is the range 1-3
  const parts = text.replace(/\s*[-–]\s*/g, '-').split(/[,;\s]+/).filter(Boolean);
  const blocks = new Set<number>();
  for (const part of parts) {
    const m = /^(\d{1,4})(?:\s*[-–]\s*(\d{1,4}))?$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (from < 1 || to < from || to > 9999 || to - from >= MAX_BLOCKS) return null;
    for (let b = from; b <= to; b++) blocks.add(b);
    if (blocks.size > MAX_BLOCKS) return null;
  }
  return [...blocks].sort((a, b) => a - b);
}

/** [1, 2, 3, 7] as "1-3, 7". */
export function formatBlocks(blocks: number[] | null | undefined): string {
  const sorted = [...new Set(blocks ?? [])].sort((a, b) => a - b);
  const runs: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (sorted[j + 1] === sorted[j] + 1) j++;
    runs.push(j > i ? `${sorted[i]}-${sorted[j]}` : String(sorted[i]));
    i = j;
  }
  return runs.join(', ');
}

/** The same sentence wherever blocks are planned: on the daily planner and in a pasted week. */
export const noDoorsInBlocks = (area: string, missing: number[]) => `${area} has no doors in block${missing.length === 1 ? '' : 's'} ${formatBlocks(missing)}.`;

export const blocksLabel = (blocks: number[] | null | undefined) => (blocks && blocks.length ? `block${blocks.length === 1 ? '' : 's'} ${formatBlocks(blocks)}` : '');

export interface PlanRowInput {
  line: number;
  day: string;
  associate: string;
  area: string;
  blocks: string;
  doors: string;
  prospects: string;
  bookings: string;
  note: string;
}

const HEADERS: Record<keyof Omit<PlanRowInput, 'line'>, string[]> = {
  day: ['day', 'date'],
  associate: ['associate', 'name', 'rep', 'code', 'rep code'],
  area: ['area', 'neighbourhood', 'neighborhood'],
  blocks: ['blocks', 'block'],
  doors: ['doors', 'door target', 'target doors'],
  prospects: ['prospects', 'prospect target', 'target prospects'],
  bookings: ['bookings', 'booking target', 'target bookings'],
  note: ['note', 'notes'],
};

/** Pasted text as plan rows. With a header row the columns can be in any order; without, PLAN_COLUMNS order. */
export function readPlanRows(text: string): { rows: PlanRowInput[]; hadHeader: boolean; problem: string | null } {
  const { rows: table, unclosed } = parseTable(text);
  const problem = unclosed ? `Line ${unclosed} has a quote (") that is never closed. Remove it or close it, then try again.` : null;
  if (table.length === 0) return { rows: [], hadHeader: false, problem };
  const first = table[0].cells.map((c) => c.toLowerCase());
  const fields = Object.keys(HEADERS) as (keyof typeof HEADERS)[];
  const hadHeader = HEADERS.associate.some((h) => first.includes(h)) && HEADERS.day.some((h) => first.includes(h));
  const index = Object.fromEntries(fields.map((f, i) => [f, hadHeader ? first.findIndex((c) => HEADERS[f].includes(c)) : i])) as Record<keyof typeof HEADERS, number>;
  const rows = table.slice(hadHeader ? 1 : 0).map(({ line, cells }) => {
    const get = (f: keyof typeof HEADERS) => (index[f] >= 0 ? (cells[index[f]] ?? '').slice(0, 500) : '');
    return { line, day: get('day'), associate: get('associate'), area: get('area'), blocks: get('blocks'), doors: get('doors'), prospects: get('prospects'), bookings: get('bookings'), note: get('note') };
  });
  return { rows, hadHeader, problem };
}

const cell = z.string().max(500);
export const PlanImportSchema = z.object({
  /** The Monday the weekday names ("Mon", "Tuesday") count from */
  week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Without this the plan is only checked: nothing is saved */
  save: z.boolean().default(false),
  rows: z.array(z.object({ line: z.number().int().min(1).max(100_000), day: cell, associate: cell, area: cell, blocks: cell, doors: cell, prospects: cell, bookings: cell, note: cell })).min(1).max(PLAN_IMPORT_MAX),
});

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const realDate = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
};

/** The Monday of the week a date is in. */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

/** "Mon" or "Tuesday" (counted from the week's Monday), 2027-01-05, or 1/5/2027. Null when it can't be read. */
export function planDay(text: string, weekStart: string): string | null {
  const t = text.trim().toLowerCase();
  const weekday = WEEKDAYS.findIndex((w) => t.length >= 3 && w.startsWith(t.replace(/\.$/, '')));
  if (weekday >= 0) return addDays(mondayOf(weekStart), weekday);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (iso) return realDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(t);
  if (us) return realDate(us[3].length === 2 ? 2000 + Number(us[3]) : Number(us[3]), Number(us[1]), Number(us[2]));
  return null;
}

export interface PlanContext {
  today: string;
  weekStart: string;
  associates: { id: string; name: string; codes: { code: string; territory_id: string }[] }[];
  areas: { id: string; name: string; territory_id: string }[];
  /** The blocks that have doors, per area id */
  blocksByArea: Map<string, Set<number>>;
}

export type PlanToSave = AssignmentInput & { line: number; blocks: number[]; associate_name: string; area_name: string };
export interface RefusedPlanRow {
  line: number;
  what: string;
  reason: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

function target(text: string, fallback: number): number | null {
  if (!text.trim()) return fallback;
  return /^\d{1,3}$/.test(text.trim()) && Number(text) <= 500 ? Number(text) : null;
}

/**
 * Checks each row against the associates, areas and door lists. A refused row never stops the
 * rest. One plan per associate per day: the first row wins and a repeat is refused.
 */
export function checkPlanRows(rows: PlanRowInput[], ctx: PlanContext): { ready: PlanToSave[]; refused: RefusedPlanRow[] } {
  const ready: PlanToSave[] = [];
  const refused: RefusedPlanRow[] = [];
  const seen = new Map<string, number>();
  for (const r of rows) {
    const what = [r.day, r.associate, r.area].map((v) => v.trim()).filter(Boolean).join(', ') || '(blank)';
    const refuse = (reason: string) => refused.push({ line: r.line, what, reason });

    const date = planDay(r.day, ctx.weekStart);
    if (!date) { refuse('Day must be a weekday (Mon), or a date like 2027-01-05 or 1/5/2027.'); continue; }
    if (date < ctx.today) { refuse('That day has passed.'); continue; }

    const byCode = ctx.associates.filter((a) => a.codes.some((c) => same(c.code, r.associate)));
    const people = byCode.length ? byCode : ctx.associates.filter((a) => same(a.name, r.associate));
    if (!r.associate.trim()) { refuse('Needs an associate (their name or rep code).'); continue; }
    if (people.length === 0) { refuse(`No active associate called "${r.associate.trim()}". Use their name as on the Assignments tab, or their rep code.`); continue; }
    if (people.length > 1) { refuse(`More than one associate is called "${r.associate.trim()}". Use their rep code.`); continue; }
    const person = people[0];

    if (!r.area.trim()) { refuse('Needs an area.'); continue; }
    const named = ctx.areas.filter((a) => same(a.name, r.area));
    if (named.length === 0) { refuse(`No area called "${r.area.trim()}". Add it on the Neighbourhoods tab first.`); continue; }
    // The same name in two territories: the one the associate has a code for
    const own = named.filter((a) => person.codes.some((c) => c.territory_id === a.territory_id));
    const area = named.length === 1 ? named[0] : own.length === 1 ? own[0] : null;
    if (!area) { refuse(`More than one territory has an area called "${r.area.trim()}".`); continue; }

    const blocks = parseBlocks(r.blocks);
    if (!blocks) { refuse('Blocks must be numbers from 1 to 9999, like "1-3, 7", or blank for the whole area.'); continue; }
    const known = ctx.blocksByArea.get(area.id) ?? new Set<number>();
    const missing = blocks.filter((b) => !known.has(b));
    if (missing.length) { refuse(noDoorsInBlocks(area.name, missing)); continue; }

    const doors = target(r.doors, DEFAULT_TARGETS.doors);
    const prospects = target(r.prospects, DEFAULT_TARGETS.prospects);
    const bookings = target(r.bookings, DEFAULT_TARGETS.bookings);
    if (doors === null || prospects === null || bookings === null) { refuse('Targets must be whole numbers from 0 to 500, or blank.'); continue; }

    const key = `${person.id}|${date}`;
    const first = seen.get(key);
    if (first !== undefined) { refuse(`Same associate and day as line ${first}.`); continue; }
    seen.set(key, r.line);

    ready.push({
      line: r.line,
      assignment_date: date,
      associate_id: person.id,
      associate_name: person.name,
      rep_code: person.codes.find((c) => c.territory_id === area.territory_id)?.code ?? null,
      territory_id: area.territory_id,
      neighbourhood_id: area.id,
      area_name: area.name,
      blocks,
      target_doors: doors,
      target_prospects: prospects,
      target_bookings: bookings,
      notes: r.note.trim() || null,
    });
  }
  return { ready, refused };
}
