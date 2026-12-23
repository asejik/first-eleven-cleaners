import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSalesDbConfigured } from '@/lib/sales-api';
import { getSalesSwitch } from '@/lib/sales-switch';
import { leadPrefill } from '@/lib/sales-handoff';
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';

/**
 * The booking form's fill-in for a "Book with them" link (AT-7, AT-8). Public: the person
 * booking has no login, so the signed token is the permission. Every link that can't be used
 * gets the same empty answer, whatever the reason. With the sales switch off, 404 (AT-17).
 */
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
    const token = typeof body?.token === 'string' ? body.token.slice(0, 200) : '';
    // Per link, and a wider limit per network: at an event many people share one address
    const ip = getClientIp(request);
    const limits = await Promise.all([
      checkRateLimitAsync(`lead-resolve:${ip}`, 200, 10 * 60 * 1000),
      checkRateLimitAsync(`lead-resolve:${ip}:${token.slice(0, 100)}`, 20, 10 * 60 * 1000),
    ]);
    if (limits.some((l) => !l.allowed)) return NextResponse.json({ error: 'Too many requests. Wait a few minutes.' }, { status: 429 });
    if (!isSalesDbConfigured()) return NextResponse.json({ prefill: null });
    const supabase = createAdminClient();
    if ((await getSalesSwitch(supabase)).mode === 'off') return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const prefill = token ? await leadPrefill(supabase, token) : null;
    return NextResponse.json({ prefill }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err: unknown) {
    return apiError('api/field/handoff/resolve', err, 500);
  }
}
