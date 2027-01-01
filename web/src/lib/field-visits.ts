import { z } from 'zod';
import { VISIT_OUTCOME_KEYS } from '@/lib/sales-visits';
import { homeKey } from '@/lib/home-key';

/**
 * A door visit sent by the field app (docs/phase-2/data-model.md `sales_visits`). The phone
 * gives each visit a client_id when it's tapped, so a re-send is saved once (weak-signal.md).
 */
export const VisitSchema = z.object({
  client_id: z.string().uuid(),
  street: z.string().trim().min(3).max(200),
  unit: z.string().trim().max(40).nullable().optional(),
  zip: z.string().trim().regex(/^\d{5}$/),
  outcome: z.enum(VISIT_OUTCOME_KEYS),
  notes: z.string().trim().max(500).nullable().optional(),
  /** "Handed out a starter bag" was ticked: one bag comes off the associate's stock (AT-6) */
  starter_bag: z.boolean().optional(),
  recorded_at: z.string().datetime({ offset: true }).optional(),
  /**
   * "Add a door" on the walk list: the area and block this address joins, so the next person
   * finds it on the list. Only kept when the area is the associate's own plan that day.
   */
  door: z.object({ neighbourhood_id: z.string().uuid(), block: z.number().int().min(1).max(9999).nullable() }).optional(),
  /** Who queued it on the phone: it must be the signed-in associate */
  owner_id: z.string().max(64).optional(),
});
export type VisitInput = z.infer<typeof VisitSchema>;

/** Up to five minutes of phone clock drift is accepted; a time further ahead is replaced by the server's. */
const MAX_AHEAD_MS = 5 * 60_000;

export function visitTime(recordedAt: string | undefined, now: Date = new Date()): string {
  const t = recordedAt ? Date.parse(recordedAt) : NaN;
  if (Number.isNaN(t) || t > now.getTime() + MAX_AHEAD_MS) return now.toISOString();
  return new Date(t).toISOString();
}

/** A home_key that names a real door: a house number and a street name (see homeKey() in lib/referrals.ts). */
export const isUsableHomeKey = (key: string) => {
  const [number, name, , zip] = key.split('|');
  return Boolean(number && name && zip && zip.length === 5);
};

/** The same rule on the phone and the server, so a bad address is caught on the form, not later. */
export const addressIsUsable = (a: { street?: string | null; unit?: string | null; zip?: string | null }) => isUsableHomeKey(homeKey(a));
