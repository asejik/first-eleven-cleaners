import { z } from 'zod';

/**
 * Daily assignments (docs/phase-2/data-model.md `sales_assignments`, AT-14): one row per
 * associate per Dallas day, with the area and the day's targets. The planner shows one row per
 * associate; saving replaces that associate's plan for the day.
 */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const AssignmentSchema = z.object({
  assignment_date: z.string().regex(DATE),
  associate_id: z.string().uuid(),
  rep_code: z.string().trim().max(20).nullable().optional(),
  territory_id: z.string().trim().min(1).max(10),
  neighbourhood_id: z.string().uuid().nullable().optional(),
  target_doors: z.number().int().min(0).max(500),
  target_prospects: z.number().int().min(0).max(500),
  target_bookings: z.number().int().min(0).max(500),
  notes: z.string().trim().max(500).nullable().optional(),
  /** The area's blocks planned that day (door lists); none is the whole area */
  blocks: z.array(z.number().int().min(1).max(9999)).max(200).optional(),
});
export type AssignmentInput = z.infer<typeof AssignmentSchema>;

export const NeighbourhoodSchema = z.object({
  territory_id: z.string().trim().min(1).max(10),
  name: z.string().trim().min(2).max(120),
  zips: z.array(z.string().regex(/^\d{5}$/)).max(40),
  notes: z.string().trim().max(1000).nullable().optional(),
  active: z.boolean().optional(),
});

export const isPlanDate = (d: string | null | undefined): d is string => Boolean(d && DATE.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)));

/** The ZIPs that don't belong to the territory (each neighbourhood ZIP must). */
export function zipsOutsideTerritory(zips: string[], territoryZips: string[]): string[] {
  const inside = new Set(territoryZips);
  return [...new Set(zips)].filter((z) => !inside.has(z));
}

type PlanRow = {
  associate_id: string;
  rep_code: string | null;
  territory_id: string;
  neighbourhood_id: string | null;
  target_doors: number;
  target_prospects: number;
  target_bookings: number;
  notes: string | null;
  blocks?: number[] | null;
};

/** "Copy from today": the same areas and targets on another day, skipping associates already planned there. */
export function copyPlan<T extends PlanRow>(from: T[], toDate: string, alreadyPlanned: Set<string>) {
  const seen = new Set<string>();
  const rows: (Omit<PlanRow, 'blocks'> & { assignment_date: string; blocks: number[] })[] = [];
  for (const r of from) {
    if (alreadyPlanned.has(r.associate_id) || seen.has(r.associate_id)) continue;
    seen.add(r.associate_id);
    rows.push({
      assignment_date: toDate,
      associate_id: r.associate_id,
      rep_code: r.rep_code,
      territory_id: r.territory_id,
      neighbourhood_id: r.neighbourhood_id,
      target_doors: r.target_doors,
      target_prospects: r.target_prospects,
      target_bookings: r.target_bookings,
      notes: r.notes,
      blocks: r.blocks ?? [],
    });
  }
  return rows;
}

/**
 * When each area was last knocked: the latest day an assignment in that neighbourhood (or, for
 * a whole-territory day, that territory) had at least one recorded visit. Each area's days are
 * checked newest first and the check stops at the first day with a visit, so it's usually one
 * small lookup per area, never a list of every visit (PostgREST returns at most 1,000 rows).
 */
export async function lastKnocked(
  assignments: { id: string; assignment_date: string; territory_id: string; neighbourhood_id: string | null }[],
  hasVisits: (assignmentId: string) => Promise<boolean>
): Promise<{ neighbourhoods: Record<string, string>; territories: Record<string, string> }> {
  const areas = new Map<string, typeof assignments>();
  for (const a of assignments) {
    const key = a.neighbourhood_id ? `n:${a.neighbourhood_id}` : `t:${a.territory_id}`;
    areas.set(key, [...(areas.get(key) ?? []), a]);
  }
  const neighbourhoods: Record<string, string> = {};
  const territories: Record<string, string> = {};
  await Promise.all(
    [...areas.entries()].map(async ([key, days]) => {
      days.sort((x, y) => (x.assignment_date < y.assignment_date ? 1 : -1));
      for (const day of days) {
        if (!(await hasVisits(day.id))) continue;
        if (key.startsWith('n:')) neighbourhoods[key.slice(2)] = day.assignment_date;
        else territories[key.slice(2)] = day.assignment_date;
        return;
      }
    })
  );
  return { neighbourhoods, territories };
}
