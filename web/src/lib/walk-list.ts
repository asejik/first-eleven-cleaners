import { doorKey, splitUnit } from '@/lib/door-lists';
import { homeKey } from '@/lib/home-key';
import { VISIT_OUTCOME_KEYS, type VisitOutcome } from '@/lib/sales-visits';

/**
 * The walk list (client 2027-01-01): the doors of the area an associate is planned in today, so
 * a visit is two taps (the address, then what happened) instead of typing. Browser-safe: the
 * same rules build the list on the server and keep it right on the phone while visits wait to
 * send.
 */
export interface WalkDoor {
  id: string;
  street: string;
  unit: string | null;
  zip: string;
  block: number | null;
  kind: 'home' | 'business';
  business_name: string | null;
  /** The latest visit by anyone, if any */
  last: { outcome: VisitOutcome; date: string } | null;
  /** On the do-not-knock list */
  dnk: boolean;
}

export interface WalkArea {
  id: string;
  name: string;
  territory_id: string;
  zips: string[];
  /** The blocks planned today; none means the whole area */
  blocks?: number[];
  doors: WalkDoor[];
}

export interface WalkList {
  date: string;
  areas: WalkArea[];
}

const isOutcome = (v: unknown): v is VisitOutcome => VISIT_OUTCOME_KEYS.includes(v as VisitOutcome);

/** The exact door an address is: a suite typed at the end of the street counts as the unit. */
export function doorKeyOf(a: { street: string; unit?: string | null; zip: string }): string {
  const { street, unit } = splitUnit(a.street.trim().replace(/\s+/g, ' '), (a.unit ?? '').trim());
  return doorKey({ street, unit, zip: a.zip });
}

/**
 * The looser key visits and the do-not-knock list go by, read the way a door list reads an
 * address: "5000 Legacy Dr Ste 100" typed in one box is suite 100, not the whole building.
 */
export function homeKeyOf(a: { street: string; unit?: string | null; zip: string }): string {
  const { street, unit } = splitUnit(a.street.trim().replace(/\s+/g, ' '), (a.unit ?? '').trim());
  return homeKey({ street, unit, zip: a.zip });
}

export interface VisitRow {
  street: string | null;
  unit: string | null;
  zip: string | null;
  outcome: string;
  recorded_at: string;
}

/**
 * The latest visit at each door. Visits are matched on the whole address, so a visit at
 * "123 Spring Creek Pkwy" never marks "123 Spring Valley Rd".
 */
export function latestVisits(visits: VisitRow[], dateOf: (iso: string) => string): Map<string, { outcome: VisitOutcome; date: string; at: string }> {
  const latest = new Map<string, { outcome: VisitOutcome; date: string; at: string }>();
  for (const v of visits) {
    if (!v.street || !v.zip || !isOutcome(v.outcome)) continue;
    const key = doorKeyOf({ street: v.street, unit: v.unit, zip: v.zip });
    const had = latest.get(key);
    if (!had || v.recorded_at > had.at) latest.set(key, { outcome: v.outcome, date: dateOf(v.recorded_at), at: v.recorded_at });
  }
  return latest;
}

/** The street's name without the house number, and the number, for walking order. */
function streetParts(street: string): { name: string; number: number } {
  const m = /^\s*(\d+)\S*\s+(.*)$/.exec(street);
  return m ? { name: m[2].toLowerCase(), number: Number(m[1]) } : { name: street.toLowerCase(), number: 0 };
}

/** Walking order: block, then street, then house number, then unit. */
export function sortDoors<T extends Pick<WalkDoor, 'street' | 'unit' | 'block'>>(doors: T[]): T[] {
  return [...doors].sort((a, b) => {
    const blocks = (a.block ?? 100_000) - (b.block ?? 100_000);
    if (blocks) return blocks;
    const x = streetParts(a.street);
    const y = streetParts(b.street);
    return x.name.localeCompare(y.name) || x.number - y.number || (a.unit ?? '').localeCompare(b.unit ?? '', 'en', { numeric: true });
  });
}

/** Something recorded on this phone that the list from the server may not show yet. */
export interface LocalVisit {
  street: string;
  unit: string | null;
  zip: string;
  outcome: VisitOutcome;
  date: string;
  /** Set when the door was added at the door: the area and block it belongs to */
  add?: { neighbourhood_id: string; block: number | null };
}

/** A visit waiting in the weak-signal queue, as a local visit (null for anything else). */
export function localVisitFrom(item: { kind: string; payload: Record<string, unknown> }, dateOf: (iso: string) => string, today: string): LocalVisit | null {
  if (item.kind !== 'visit') return null;
  const p = item.payload;
  if (typeof p.street !== 'string' || typeof p.zip !== 'string' || !isOutcome(p.outcome)) return null;
  const door = p.door as { neighbourhood_id?: unknown; block?: unknown } | undefined;
  return {
    street: p.street,
    unit: typeof p.unit === 'string' ? p.unit : null,
    zip: p.zip,
    outcome: p.outcome,
    date: typeof p.recorded_at === 'string' ? dateOf(p.recorded_at) : today,
    add: door && typeof door.neighbourhood_id === 'string' ? { neighbourhood_id: door.neighbourhood_id, block: typeof door.block === 'number' ? door.block : null } : undefined,
  };
}

/**
 * The area's doors with what was done on this phone laid over them, in the order given (later
 * wins): the outcome shows at once, "Do not knock again" marks the door, and a door added at the
 * door appears in its block. Nothing here is saved: it's what the screen shows until the server's
 * list catches up.
 */
export function withLocalVisits(area: WalkArea, local: LocalVisit[]): WalkDoor[] {
  const doors = area.doors.map((d) => ({ ...d }));
  const byKey = new Map(doors.map((d) => [doorKeyOf(d), d]));
  for (const v of local) {
    const key = doorKeyOf(v);
    let door = byKey.get(key);
    if (!door) {
      if (v.add?.neighbourhood_id !== area.id) continue;
      const { street, unit } = splitUnit(v.street.trim().replace(/\s+/g, ' '), (v.unit ?? '').trim());
      door = { id: `local:${key}`, street, unit: unit || null, zip: v.zip, block: v.add.block, kind: 'home', business_name: null, last: null, dnk: false };
      doors.push(door);
      byKey.set(key, door);
    }
    // The server's list may already hold a later day's visit; the phone's own is never older than today's
    if (!door.last || v.date >= door.last.date) door.last = { outcome: v.outcome, date: v.date };
    if (v.outcome === 'do_not_knock') door.dnk = true;
  }
  return sortDoors(doors);
}

export interface DoorGroup {
  id: string;
  label: string;
  doors: WalkDoor[];
}

/** By block when the area has blocks (doors without one last); otherwise by street. */
export function groupDoors(doors: WalkDoor[]): DoorGroup[] {
  const byBlock = doors.some((d) => d.block !== null);
  const groups = new Map<string, DoorGroup>();
  for (const d of doors) {
    const street = streetParts(d.street).name;
    const id = byBlock ? (d.block === null ? 'none' : `b${d.block}`) : `s:${street}`;
    const label = byBlock ? (d.block === null ? 'No block' : `Block ${d.block}`) : d.street.replace(/^\s*\d+\S*\s+/, '');
    const group = groups.get(id) ?? { id, label, doors: [] };
    group.doors.push(d);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/**
 * Still to do today: never visited, or "Not home" on an earlier day (due a second visit). A door
 * on the do-not-knock list is never to do.
 */
export function isToDo(door: WalkDoor, today: string): boolean {
  if (door.dnk) return false;
  if (!door.last) return true;
  return door.last.outcome === 'not_home' && door.last.date < today;
}

export const countToDo = (doors: WalkDoor[], today: string) => doors.filter((d) => isToDo(d, today)).length;

/** Doors whose address or business name has every word typed. */
export function searchDoors(doors: WalkDoor[], text: string): WalkDoor[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return doors;
  return doors.filter((d) => {
    const hay = `${d.street} ${d.unit ?? ''} ${d.business_name ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export const doorLabel = (d: Pick<WalkDoor, 'street' | 'unit'>) => [d.street, d.unit].filter(Boolean).join(', ');
