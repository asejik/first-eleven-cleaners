/** Browser-safe: used by referrals and the do-not-knock list on the server, and by the field app. */
const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'north', 'south', 'east', 'west']);
const UNIT_WORDS = /\b(apt|apartment|unit|suite|ste|no|number)\b/g;

/**
 * One home, however it's typed: house number, the street's name (so "Main St" and "Main
 * Street" match), the unit (a neighbour in another apartment is someone else) and the ZIP.
 */
export function homeKey(a: { street?: string | null; unit?: string | null; zip?: string | null }): string {
  const words = String(a.street ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const number = /^\d/.test(words[0] ?? '') ? words.shift() : '';
  const name = words.find((w) => !DIRECTIONS.has(w)) ?? '';
  const unit = String(a.unit ?? '').toLowerCase().replace(UNIT_WORDS, '').replace(/[^a-z0-9]/g, '');
  const zip = String(a.zip ?? '').replace(/\D/g, '').slice(0, 5);
  return [number, name, unit, zip].join('|');
}
