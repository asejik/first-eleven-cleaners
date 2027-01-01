import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { FIELD_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { isUsableHomeKey } from '@/lib/field-visits';
import { homeKey } from '@/lib/home-key';
import { homeKeyOf } from '@/lib/walk-list';
import { apiError } from '@/lib/api-errors';

/**
 * "Do not knock" check as the associate types an address (AT-5). Answers yes or no only: never
 * why, who asked, or any other detail from the do-not-contact list (docs/phase-2/access.md).
 */
export const dynamic = 'force-dynamic';

const Schema = z.object({
  street: z.string().trim().max(200),
  unit: z.string().trim().max(40).nullable().optional(),
  zip: z.string().trim().regex(/^\d{5}$/),
});

export async function POST(request: Request) {
  try {
    const guard = await salesGuard(request, FIELD_ROLES, { bucket: 'field-address', max: 120 });
    if (guard.error) return guard.error;
    const parsed = Schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ doNotKnock: false });
    // A suite typed at the end of the street is the unit (as visits are saved); the key as
    // typed is checked too, for addresses put on the list before that
    const key = homeKeyOf(parsed.data);
    if (!isUsableHomeKey(key) || !isSalesDbConfigured()) return NextResponse.json({ doNotKnock: false });
    const { data, error } = await createAdminClient().from('contact_suppressions').select('id').eq('kind', 'address').in('value', [...new Set([key, homeKey(parsed.data)])]).limit(1);
    if (error) throw error;
    return NextResponse.json({ doNotKnock: (data || []).length > 0 });
  } catch (err: unknown) {
    return apiError('api/field/address-check', err, 500);
  }
}
