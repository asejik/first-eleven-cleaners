import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { getSalesSwitch, salesOpenFor } from '@/lib/sales-switch';

/**
 * The Phase 2 switch applied to pages and API routes. A closed sales screen or API answers
 * "not found", as if it didn't exist (AT-17). The role itself is still checked first by the
 * proxy (pages) and verifyApiAuth (APIs); this only adds the switch.
 */
const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) && !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

/** Local mock mode (no database) is open in development only, like verifyApiAuth's mock admin. */
const mockOpen = () => process.env.NODE_ENV !== 'production';

/** For API routes, after verifyApiAuth: a 404 response when the switch is closed to this caller. */
export async function salesClosedResponse(customer: { id: string; role?: string | null } | null | undefined): Promise<NextResponse | null> {
  if (!isSupabaseConfigured()) return mockOpen() ? null : notFoundResponse();
  if (!customer) return notFoundResponse();
  const open = salesOpenFor(await getSalesSwitch(createAdminClient()), { id: customer.id, role: customer.role });
  return open ? null : notFoundResponse();
}

/** For sales pages (server components): whether the signed-in staff member may open them. */
export async function canOpenSalesPage(): Promise<boolean> {
  if (!isSupabaseConfigured()) return mockOpen();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  const admin = createAdminClient();
  const { data: customer } = await admin.from('customers').select('id, role').eq('auth_id', user.id).maybeSingle();
  if (!customer) return false;
  return salesOpenFor(await getSalesSwitch(admin), { id: customer.id, role: customer.role });
}

function notFoundResponse() {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}
