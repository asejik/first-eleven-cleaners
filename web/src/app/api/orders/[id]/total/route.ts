import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limiter';
import { decideTotal } from '@/lib/total-approval';
import { apiError } from '@/lib/api-errors';

/**
 * Approve or decline a final total above the card hold (client 2026-12-01). Reached from the
 * private tracking link (the unguessable order UUID, the same access as the pay and quote
 * links) or the customer's dashboard. Rate-limited per network and per order.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ONE_HOUR = 60 * 60 * 1000;

const TotalSchema = z.object({ decision: z.enum(['approve', 'decline']), total: z.number().positive() });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    const [ipCheck, orderCheck] = await Promise.all([
      checkRateLimitAsync(`order_total_ip:${getClientIp(request)}`, 20, ONE_HOUR),
      checkRateLimitAsync(`order_total_order:${id}`, 10, ONE_HOUR),
    ]);
    if (!ipCheck.allowed || !orderCheck.allowed) {
      return NextResponse.json({ error: 'Too many attempts. Please wait an hour or call us.' }, { status: 429 });
    }
    const parsed = TotalSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Please choose Approve or Decline.' }, { status: 400 });

    const result = await decideTotal(createAdminClient(), { orderId: id, ...parsed.data });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ success: true, message: result.message, charged: result.charged });
  } catch (err: unknown) {
    return apiError('api/orders/[id]/total', err, 500);
  }
}
