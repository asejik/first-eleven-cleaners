import type { VisitOutcome } from '@/lib/sales-visits';

/**
 * Coverage (client 2027-01-01, door lists part 4): for each area and block, how many doors are
 * on the list, how many have been knocked, how many are due a second visit and how many nobody
 * has been to. Browser-safe, counts only: no address leaves the server for this.
 *
 * A door is one of the walk list's doors, and its visit is the latest one at that exact address
 * (lib/walk-list.ts `latestVisits`), so this screen and the associate's phone never disagree.
 */
export interface CoverageDoor {
  neighbourhood_id: string;
  block: number | null;
  /** The latest visit by anyone, if any */
  last: { outcome: VisitOutcome; date: string } | null;
  /** On the do-not-knock list */
  dnk: boolean;
}

export interface CoverageCount {
  doors: number;
  /** Visited at least once, whatever happened */
  knocked: number;
  /** The latest visit was "Not home": due a second visit */
  again: number;
  /** Nobody has been, and it may be knocked */
  never: number;
  /** On the do-not-knock list: never to be knocked, visited or not */
  dnk: number;
  /** The day of the latest visit at any of these doors */
  last: string | null;
}

export interface BlockCoverage extends CoverageCount {
  /** null: the doors with no block */
  block: number | null;
}

export interface AreaCoverage extends CoverageCount {
  id: string;
  name: string;
  active: boolean;
  /** Empty when none of the area's doors has a block */
  blocks: BlockCoverage[];
}

export const emptyCoverage = (): CoverageCount => ({ doors: 0, knocked: 0, again: 0, never: 0, dnk: 0, last: null });

function add(count: CoverageCount, door: CoverageDoor) {
  count.doors += 1;
  if (door.last) {
    count.knocked += 1;
    if (!count.last || door.last.date > count.last) count.last = door.last.date;
  }
  if (door.dnk) count.dnk += 1;
  else if (!door.last) count.never += 1;
  else if (door.last.outcome === 'not_home') count.again += 1;
}

export function countCoverage(doors: CoverageDoor[]): CoverageCount {
  const count = emptyCoverage();
  for (const d of doors) add(count, d);
  return count;
}

/** Still to knock: never visited, or due a second visit. */
export const leftToKnock = (c: Pick<CoverageCount, 'again' | 'never'>) => c.again + c.never;

/** The share knocked, as a whole percent (an area with no doors is 0). */
export const knockedPercent = (c: Pick<CoverageCount, 'doors' | 'knocked'>) => (c.doors ? Math.round((c.knocked / c.doors) * 100) : 0);

/**
 * A line per area that has doors, by name, each with a line per block (doors without a block
 * last). An area whose doors have no blocks at all has no block lines.
 */
export function areaCoverage(areas: { id: string; name: string; active: boolean }[], doors: CoverageDoor[]): AreaCoverage[] {
  const byArea = new Map<string, { total: CoverageCount; blocks: Map<number | null, CoverageCount> }>();
  for (const d of doors) {
    const area = byArea.get(d.neighbourhood_id) ?? { total: emptyCoverage(), blocks: new Map<number | null, CoverageCount>() };
    byArea.set(d.neighbourhood_id, area);
    add(area.total, d);
    const block = area.blocks.get(d.block) ?? emptyCoverage();
    area.blocks.set(d.block, block);
    add(block, d);
  }
  return areas
    .filter((a) => byArea.has(a.id))
    .map((a) => {
      const { total, blocks } = byArea.get(a.id)!;
      const lines = [...blocks.entries()].map(([block, count]) => ({ block, ...count })).sort((x, y) => (x.block ?? Infinity) - (y.block ?? Infinity));
      return { id: a.id, name: a.name, active: a.active, ...total, blocks: lines.some((l) => l.block !== null) ? lines : [] };
    })
    .sort((x, y) => x.name.localeCompare(y.name));
}
