import { DRY_CLEAN_PRICES } from '@/lib/constants';

/** Shown first at intake (client 2026-12-01: "most-used items first"). */
export const MOST_USED_ITEMS = ['shirt_blouse', 'pants_skirt', 'laundered_shirt', 'blouse', 'jeans', 'dress', 'jacket', 'sweater', 'comforter_queen'];

/** Which item keys the counter shows. Anything already counted stays on screen. */
export function visibleItemKeys(counts: Record<string, number>, search: string, showAll: boolean): { keys: string[]; hidden: number } {
  const all = Object.keys(DRY_CLEAN_PRICES).filter((k) => DRY_CLEAN_PRICES[k].category !== 'alteration');
  const wanted = search.trim().toLowerCase();
  if (wanted) return { keys: all.filter((k) => DRY_CLEAN_PRICES[k].label.toLowerCase().includes(wanted)), hidden: 0 };
  const first = [...MOST_USED_ITEMS, ...all.filter((k) => !MOST_USED_ITEMS.includes(k) && (counts[k] || 0) > 0)];
  const rest = all.filter((k) => !first.includes(k));
  return { keys: showAll ? [...first, ...rest] : first, hidden: showAll ? 0 : rest.length };
}
