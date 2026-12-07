// The marketing sources' names, safe for the browser (lib/marketing-source.ts is server only).
export const VAN_SOURCE = 'VAN-01';
/**
 * The printed pieces' QR codes (client 2026-12-07): firstelevencleaners.com/lc, /card, /ref and
 * /bag open booking and record the piece. They are printed: never rename or remove one.
 */
export const PRINT_SOURCES = {
  lc: 'PRINT-LC',
  card: 'PRINT-CARD',
  ref: 'PRINT-REF',
  bag: 'PRINT-BAG',
} as const;
export type PrintPiece = keyof typeof PRINT_SOURCES;
export const MARKETING_SOURCES: readonly string[] = [VAN_SOURCE, ...Object.values(PRINT_SOURCES)];
export const SOURCE_LABELS: Record<string, string> = {
  [VAN_SOURCE]: 'Van wrap',
  [PRINT_SOURCES.lc]: 'Lobby card and banner',
  [PRINT_SOURCES.card]: 'Business card',
  [PRINT_SOURCES.ref]: 'Referral card',
  [PRINT_SOURCES.bag]: 'Starter Bag tag',
};
