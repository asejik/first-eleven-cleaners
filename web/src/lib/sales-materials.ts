import { z } from 'zod';
import { addressIsUsable } from '@/lib/field-visits';

/**
 * Starter bags and printed pieces (docs/phase-2/screens.md "Starter bag" and "Materials", AT-6).
 * Browser-safe: the rules shared by the field app, the Materials tab and the server.
 */

/** The "Starter bag" row (20261222_material_handouts.sql): fixed, so the item can be renamed. */
export const STARTER_BAG_ID = '5b000000-0000-4000-8000-000000000001';

/** At or below this, an associate's stock shows "Low" */
export const LOW_STOCK = 5;
export const MAX_HAND_OUT = 50;

/** An associate's stock: what they were given, minus what they handed out and gave back. */
export const onHand = (s: { given: number; handed_out: number; returned: number }) => s.given - s.handed_out - s.returned;

/** Below zero means a hand-out was recorded for stock nobody logged: the count needs a look. */
export type StockFlag = 'off' | 'low' | null;
export const stockFlag = (count: number): StockFlag => (count < 0 ? 'off' : count <= LOW_STOCK ? 'low' : null);

/** A hand-out sent by the field app: to one of the associate's prospects, or to an address. */
export const HandOutSchema = z
  .object({
    client_id: z.string().uuid(),
    material_id: z.string().uuid(),
    quantity: z.number().int().min(1).max(MAX_HAND_OUT),
    prospect_id: z.string().uuid().nullable().optional(),
    street: z.string().trim().max(200).nullable().optional(),
    unit: z.string().trim().max(40).nullable().optional(),
    zip: z.string().trim().regex(/^\d{5}$/).nullable().optional(),
    recorded_at: z.string().datetime({ offset: true }).optional(),
    /** Who queued it on the phone: it must be the signed-in associate */
    owner_id: z.string().max(64).optional(),
  })
  .refine((h) => Boolean(h.prospect_id) || addressIsUsable(h), { message: 'Needs a prospect or an address' });

const name = z.string().trim().min(2).max(120);
const unitCost = z.number().min(0).max(10_000).nullable();

/** What a manager does on the Materials tab. */
export const MaterialActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add_item'), name, unit_cost: unitCost.optional() }),
  z.object({ action: z.literal('update_item'), id: z.string().uuid(), name: name.optional(), unit_cost: unitCost.optional(), active: z.boolean().optional() }),
  z.object({
    action: z.enum(['give', 'take_back']),
    /** One per press, so a double press counts once */
    client_id: z.string().uuid(),
    material_id: z.string().uuid(),
    associate_id: z.string().uuid(),
    quantity: z.number().int().min(1).max(1_000),
  }),
]);

type Queued = { kind: string; payload: Record<string, unknown> };

/** Hand-outs of an item still waiting on the phone, so "on hand" is right before they're sent. */
export function waitingHandOuts(items: Queued[], materialId: string): number {
  return items.reduce((n, i) => {
    if (i.kind === 'visit' && i.payload.starter_bag === true && materialId === STARTER_BAG_ID) return n + 1;
    if (i.kind === 'hand_out' && i.payload.material_id === materialId) return n + Number(i.payload.quantity ?? 0);
    return n;
  }, 0);
}
