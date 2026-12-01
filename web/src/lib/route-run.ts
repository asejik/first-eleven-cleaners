/**
 * The driver's run (client 2026-12-01): "Windows first, since those are promises to the
 * customer. Inside each window, let Google plan the best order, with pickups and deliveries
 * together as one run that starts and ends at the plant. Let the driver move a stop by hand."
 * Client-safe ordering rules; the Google and database side is lib/route-plan.ts.
 */
export interface RunStop {
  id: string;
  window: 'morning' | 'evening';
  address: string;
  zip: string;
}

const WINDOWS = ['morning', 'evening'] as const;

export const inWindowOrder = <T extends { window: RunStop['window'] }>(stops: readonly T[]): T[] =>
  WINDOWS.flatMap((w) => stops.filter((s) => s.window === w));

/**
 * A saved order applied to the current stops: known stops keep their place, new ones go to the
 * end of their window, finished ones drop out. Windows always come first.
 */
export function applySavedOrder(stops: readonly RunStop[], savedIds: readonly string[]): RunStop[] {
  const rank = new Map(savedIds.map((id, i) => [id, i]));
  return inWindowOrder([...stops].sort((a, b) => (rank.get(a.id) ?? savedIds.length) - (rank.get(b.id) ?? savedIds.length)));
}

/** Moves a stop one place within its window; unchanged at the window's edge. */
export function moveStop(stops: readonly Pick<RunStop, 'id' | 'window'>[], id: string, step: -1 | 1): string[] {
  const ids = stops.map((s) => s.id);
  const from = ids.indexOf(id);
  const to = from + step;
  if (from < 0 || !stops[to] || stops[to].window !== stops[from].window) return ids;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return ids;
}
