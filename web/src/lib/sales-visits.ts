/**
 * Door visit outcomes (docs/phase-2/screens.md, data-model.md `sales_visits.outcome`), in the
 * order the field app shows them. Browser-safe: no server imports.
 */
export const VISIT_OUTCOMES = [
  { key: 'not_home', label: 'Not home' },
  { key: 'not_interested', label: 'Not interested' },
  { key: 'interested', label: 'Interested' },
  { key: 'callback', label: 'Call back later' },
  { key: 'booked', label: 'Booked now' },
  { key: 'existing_customer', label: 'Already a customer' },
  { key: 'do_not_knock', label: 'Do not knock again' },
] as const;

export type VisitOutcome = (typeof VISIT_OUTCOMES)[number]['key'];

export const VISIT_OUTCOME_KEYS = VISIT_OUTCOMES.map((o) => o.key) as [VisitOutcome, ...VisitOutcome[]];

export const outcomeLabel = (key: string) => VISIT_OUTCOMES.find((o) => o.key === key)?.label ?? key;

/** A door counts as knocked for every outcome; a prospect is counted when one is registered. */
export interface VisitCounts {
  doors: number;
  byOutcome: Record<VisitOutcome, number>;
}

export function emptyCounts(): VisitCounts {
  return { doors: 0, byOutcome: Object.fromEntries(VISIT_OUTCOME_KEYS.map((k) => [k, 0])) as Record<VisitOutcome, number> };
}

export function countVisits(visits: { outcome: string }[]): VisitCounts {
  const counts = emptyCounts();
  for (const v of visits) {
    counts.doors += 1;
    if (v.outcome in counts.byOutcome) counts.byOutcome[v.outcome as VisitOutcome] += 1;
  }
  return counts;
}
