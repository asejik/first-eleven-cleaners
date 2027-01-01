import { z } from 'zod';
import { homeKey } from '@/lib/home-key';
import { isUsableHomeKey } from '@/lib/field-visits';

/**
 * Door lists (client 2027-01-01): the doors of an area, loaded by pasting rows from a
 * spreadsheet or uploading a CSV. Browser-safe: the screen reads the text into rows with this
 * file, and the server checks every row again with the same rules before saving anything.
 * A door is an address (home or business) with its area and block number; the same address
 * loaded again updates the door it already is.
 */
export const DOOR_IMPORT_MAX = 5000;
export const DOOR_COLUMNS = ['address', 'unit', 'zip', 'area', 'block', 'type', 'business name'] as const;

export interface TableRow {
  /** The line it starts on in what was pasted, blank lines counted */
  line: number;
  cells: string[];
}

/**
 * Text from a spreadsheet (tabs) or a CSV file (commas, quotes) as rows of cells. Blank lines are
 * dropped but still counted, so a row's line matches the sheet. Quotes only mean something in a
 * CSV: pasted from a spreadsheet, a quote is just a character. `unclosed` is the line of a CSV
 * quote that was never closed (everything after it would be read as one cell).
 */
export function parseTable(text: string): { rows: TableRow[]; unclosed: number | null } {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const tabs = (src.split('\n', 1)[0] ?? '').includes('\t');
  const delimiter = tabs ? '\t' : ',';
  const rows: TableRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let quoteLine = 0;
  const endRow = () => {
    cells.push(cell);
    const trimmed = cells.map((v) => v.trim());
    if (trimmed.some(Boolean)) rows.push({ line: startLine, cells: trimmed });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\n') line += 1;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (!tabs && c === '"' && cell.trim() === '') { quoted = true; quoteLine = line; cell = ''; }
    else if (c === delimiter) { cells.push(cell); cell = ''; }
    else if (c === '\n') { endRow(); startLine = line; }
    else cell += c;
  }
  endRow();
  return { rows, unclosed: quoted ? quoteLine : null };
}

export interface DoorInput {
  /** The line in what was pasted, counting the header, so a refused row can be found */
  line: number;
  street: string;
  unit: string;
  zip: string;
  area: string;
  block: string;
  kind: string;
  business_name: string;
}

const HEADERS: Record<keyof Omit<DoorInput, 'line'>, RegExp> = {
  street: /^(address|street|street address|house number and street)$/,
  unit: /^(unit|apt|apartment|suite|ste)$/,
  zip: /^(zip|zip code|zipcode|postal code)$/,
  area: /^(area|neighbou?rhood)$/,
  block: /^(block|block number|block no|block #)$/,
  kind: /^(type|kind|home or business|home\/business)$/,
  business_name: /^(business name|business|name)$/,
};
const FIELDS = Object.keys(HEADERS) as (keyof typeof HEADERS)[];

/**
 * The rows as doors. With a header row, the columns can be in any order; without one they are
 * taken in the order address, unit, ZIP, area, block, type, business name.
 */
export function readDoorRows(text: string): { doors: DoorInput[]; hadHeader: boolean; problem: string | null } {
  const { rows: table, unclosed } = parseTable(text);
  const problem = unclosed ? `Line ${unclosed} has a quote (") that is never closed. Remove it or close it, then try again.` : null;
  if (table.length === 0) return { doors: [], hadHeader: false, problem };
  const first = table[0].cells.map((h) => h.toLowerCase().replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim());
  const hadHeader = first.some((h) => HEADERS.street.test(h)) && first.some((h) => HEADERS.zip.test(h));
  const at = (f: keyof typeof HEADERS, i: number) => (hadHeader ? first.findIndex((h) => HEADERS[f].test(h)) : i);
  const index = Object.fromEntries(FIELDS.map((f, i) => [f, at(f, i)])) as Record<keyof typeof HEADERS, number>;
  const doors = table.slice(hadHeader ? 1 : 0).map(({ line, cells }) => {
    const get = (f: keyof typeof HEADERS) => (index[f] >= 0 ? cells[index[f]] ?? '' : '');
    return { line, street: get('street'), unit: get('unit'), zip: get('zip'), area: get('area'), block: get('block'), kind: get('kind'), business_name: get('business_name') };
  });
  return { doors, hadHeader, problem };
}

const cell = (max: number) => z.string().max(max).default('');
export const DoorImportSchema = z.object({
  territory_id: z.string().trim().min(1).max(10),
  /** Without this the list is only checked: nothing is saved */
  save: z.boolean().default(false),
  doors: z
    .array(z.object({ line: z.number().int().min(1).max(100_000), street: cell(255), unit: cell(50), zip: cell(20), area: cell(120), block: cell(20), kind: cell(40), business_name: cell(160) }))
    .min(1)
    .max(DOOR_IMPORT_MAX),
});

export interface DoorArea {
  id: string;
  name: string;
  zips: string[];
  active: boolean;
}
/**
 * One door, however it's typed: the house number, the whole street name (so "Spring Valley Rd"
 * and "Spring Creek Pkwy" are two doors; "Rd" and "Road" the same one), the unit and the ZIP.
 * Stricter than homeKey, which is kept beside it to match visits and the do-not-knock list.
 */
const STREET_WORDS: Record<string, string> = {
  street: 'st', avenue: 'ave', av: 'ave', road: 'rd', drive: 'dr', boulevard: 'blvd', lane: 'ln', court: 'ct', parkway: 'pkwy', circle: 'cir', place: 'pl',
  trail: 'trl', highway: 'hwy', terrace: 'ter', square: 'sq', north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
};
export function doorKey(a: { street: string; unit: string; zip: string }): string {
  const words = a.street.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map((w) => STREET_WORDS[w] ?? w);
  const unit = a.unit.toLowerCase().replace(/\b(apt|apartment|unit|suite|ste|no|number)\b/g, '').replace(/[^a-z0-9]/g, '');
  return [words.join(' '), unit, a.zip].join('|');
}

/** "5000 Legacy Dr Ste 100" with no unit of its own: the suite is the unit. A unit has a digit or is one letter, so "12 Unit Ct" stays a street. */
const TRAILING_UNIT = /[\s,]+(?:(?:apt|apartment|unit|suite|ste)\.?\s*#?|#)\s*([a-z]?\d[a-z0-9-]{0,8}|[a-z])$/i;
export function splitUnit(street: string, unit: string): { street: string; unit: string } {
  if (unit) return { street, unit };
  const m = TRAILING_UNIT.exec(street);
  return m ? { street: street.slice(0, m.index).trim(), unit: m[1] } : { street, unit };
}

export interface DoorToSave {
  line: number;
  door_key: string;
  /** Whether the list gave a type or a business name: when it didn't, a door already loaded keeps its own */
  kind_given: boolean;
  neighbourhood_id: string;
  block: number | null;
  street: string;
  unit: string | null;
  zip: string;
  home_key: string;
  kind: 'home' | 'business';
  business_name: string | null;
}
export interface RefusedDoor {
  line: number;
  address: string;
  reason: string;
}

const HOME = /^(home|house|residential|residence|h)$/;
const BUSINESS = /^(business|commercial|biz|b|office|apartment community|apartments|apartment)$/;

/** Every row checked against the territory and its areas: what can be saved, and what is refused and why. */
export function checkDoors(doors: readonly DoorInput[], territoryId: string, territoryZips: ReadonlySet<string>, areas: readonly DoorArea[]): { ready: DoorToSave[]; refused: RefusedDoor[] } {
  const byName = new Map(areas.filter((a) => a.active).map((a) => [a.name.trim().toLowerCase(), a]));
  const seen = new Map<string, number>();
  const ready: DoorToSave[] = [];
  const refused: RefusedDoor[] = [];
  for (const d of doors) {
    const { street, unit } = splitUnit(d.street.trim().replace(/\s+/g, ' '), d.unit.trim());
    const digits = d.zip.replace(/\D/g, '');
    // 5 digits, or ZIP+4
    const zip = digits.length === 5 || digits.length === 9 ? digits.slice(0, 5) : '';
    const address = [d.street.trim(), d.unit.trim(), d.zip.trim()].filter(Boolean).join(', ') || '(blank)';
    const refuse = (reason: string) => refused.push({ line: d.line, address, reason });
    const home = homeKey({ street, unit, zip });
    const key = doorKey({ street, unit, zip });
    if (!isUsableHomeKey(home) || key.length > 300) { refuse('Needs a house number, a street and a 5-digit ZIP.'); continue; }
    if (!territoryZips.has(zip)) { refuse(`ZIP ${zip} is not in territory ${territoryId}.`); continue; }
    const area = byName.get(d.area.trim().toLowerCase());
    if (!area) { refuse(d.area.trim() ? `No area called "${d.area.trim()}" in territory ${territoryId}.` : 'Needs an area.'); continue; }
    if (area.zips.length > 0 && !area.zips.includes(zip)) { refuse(`ZIP ${zip} is not one of ${area.name}'s ZIPs.`); continue; }
    const blockText = d.block.trim();
    const block = blockText === '' ? null : /^\d{1,4}$/.test(blockText) && Number(blockText) >= 1 ? Number(blockText) : NaN;
    if (Number.isNaN(block)) { refuse('Block must be a number from 1 to 9999, or blank.'); continue; }
    const name = d.business_name.trim();
    const kindText = d.kind.trim().toLowerCase();
    const kind = kindText === '' ? (name ? 'business' : 'home') : HOME.test(kindText) ? 'home' : BUSINESS.test(kindText) ? 'business' : null;
    if (!kind) { refuse('Type must be "home" or "business".'); continue; }
    const earlier = seen.get(key);
    if (earlier) { refuse(`Same address as line ${earlier}.`); continue; }
    seen.set(key, d.line);
    ready.push({ line: d.line, door_key: key, kind_given: Boolean(kindText || name), neighbourhood_id: area.id, block, street, unit: unit || null, zip, home_key: home, kind, business_name: kind === 'business' && name ? name : null });
  }
  return { ready, refused };
}

/**
 * A door loaded again keeps what the new list leaves blank: a list without a block column
 * doesn't wipe the blocks, and one without a type doesn't turn a business back into a home.
 */
export function keepWhatIsBlank(d: Pick<DoorToSave, 'block' | 'kind' | 'business_name' | 'kind_given'>, was: { block: number | null; kind: string; business_name: string | null }) {
  return { block: d.block ?? was.block, kind: d.kind_given ? d.kind : was.kind, business_name: d.kind_given ? d.business_name : was.business_name };
}
