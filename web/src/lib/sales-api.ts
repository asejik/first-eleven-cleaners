import { NextResponse } from 'next/server';
import { verifyApiAuth } from '@/lib/supabase/auth-helpers';
import { salesClosedResponse } from '@/lib/sales-access';
import type { UserRole } from '@/types';
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limiter';

/**
 * The checks every Phase 2 API runs, in order (docs/phase-2/access.md): the role
 * (verifyApiAuth), the sales switch (closed means 404, AT-17), then a rate limit per staff
 * member. Sales manager routes pass ['admin', 'sales_manager'] (admin already counts as a
 * sales manager); field routes pass ['admin', 'sales_manager', 'rep'].
 */
export type SalesCaller = { id: string; email: string | null; role: string | null };

export const SALES_MANAGER_ROLES: UserRole[] = ['admin', 'sales_manager'];
export const FIELD_ROLES: UserRole[] = ['admin', 'sales_manager', 'rep'];

export const isSalesDbConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

export async function salesGuard(
  request: Request,
  roles: UserRole[],
  { bucket, max = 120, windowMs = 60_000 }: { bucket: string; max?: number; windowMs?: number }
): Promise<{ caller: SalesCaller; error?: undefined } | { caller?: undefined; error: Response }> {
  const auth = await verifyApiAuth(roles, request);
  if (auth.errorResponse) return { error: auth.errorResponse };
  const closed = await salesClosedResponse(auth.customer);
  if (closed) return { error: closed };
  const caller: SalesCaller = {
    id: auth.customer?.id || 'mock-admin',
    email: auth.customer?.email || null,
    role: auth.customer?.role || null,
  };
  const limit = await checkRateLimitAsync(`sales:${bucket}:${caller.id}:${getClientIp(request)}`, max, windowMs);
  if (!limit.allowed) return { error: NextResponse.json({ error: 'Too many requests. Wait a minute and try again.' }, { status: 429 }) };
  return { caller };
}

/** A manager is a sales manager or the owner. */
export const isManager = (caller: SalesCaller) => caller.role === 'admin' || caller.role === 'sales_manager';
