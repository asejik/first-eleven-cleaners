/**
 * Handing a bag to the plant (client 2026-12-01): the plant's ticket number and piece count,
 * flagged when the count differs from intake's. Wash & fold is weighed, not counted, so an
 * order holding laundry has nothing to compare against.
 */
interface CountedItem {
  service_type?: string | null;
  quantity: number;
  quote_status?: string | null;
}

/** Pieces intake counted, or null when the order includes uncounted laundry. */
export function intakePieceCount(items: readonly CountedItem[] | null | undefined): number | null {
  const lines = (items || []).filter((i) => i.quote_status !== 'returned');
  if (lines.length === 0 || lines.some((i) => i.service_type === 'wash_fold')) return null;
  return lines.reduce((sum, i) => sum + i.quantity, 0);
}

export function countMismatch(items: readonly CountedItem[] | null | undefined, plantCount: number | null | undefined): boolean {
  const ours = intakePieceCount(items);
  return ours !== null && plantCount !== null && plantCount !== undefined && ours !== plantCount;
}
