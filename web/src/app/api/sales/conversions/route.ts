import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SALES_MANAGER_ROLES, isSalesDbConfigured, salesGuard } from '@/lib/sales-api';
import { getSalesSwitch } from '@/lib/sales-switch';
import { loadFieldSales, loadReps, personNames, rowsFor, type SaleStatus } from '@/lib/sales-report';
import { greetingFirstName } from '@/lib/sanitize';
import { addDaysToDate, texasDate, texasDayStartUtc } from '@/lib/texas-time';
import { apiError } from '@/lib/api-errors';

/**
 * Bookings from field sales (docs/phase-2/screens.md "Conversions"): the prospect, the
 * associate, and what became of the booking. Sales managers and the owner; read only. A
 * customer who came by the code alone shows by first name; no order number, total or payment
 * detail is returned (access.md rule 1).
 */
export const dynamic = 'force-dynamic';

const PERIODS = [7, 30, 90, 0]; // 0: since the start
const LISTED = 500;

export async function GET(request: Request) {
  try {
    const guard = await salesGuard(request, SALES_MANAGER_ROLES, { bucket: 'sales-conversions', max: 60 });
    if (guard.error) return guard.error;
    const asked = Number(new URL(request.url).searchParams.get('days') ?? 30);
    const days = PERIODS.includes(asked) ? asked : 30;
    if (!isSalesDbConfigured()) return NextResponse.json({ days, counts: {}, sales: [], limited: false, testLeftOut: 0 });

    const supabase = createAdminClient();
    const [reps, settings] = await Promise.all([loadReps(supabase), getSalesSwitch(supabase)]);
    // Whole Dallas days: 7 days is today and the six before it
    const since = days ? texasDayStartUtc(addDaysToDate(texasDate(), 1 - days)) : null;
    const { sales: all } = await loadFieldSales(supabase, reps);
    const inPeriod = all.filter((s) => !since || Date.parse(s.booked_at) >= Date.parse(since));
    const sales = inPeriod.filter((s) => settings.mode !== 'on' || !s.is_test);
    const counts: Partial<Record<SaleStatus, number>> = {};
    for (const s of sales) counts[s.status] = (counts[s.status] ?? 0) + 1;

    const listed = sales.slice(0, LISTED);
    const [names, prospects, customers] = await Promise.all([
      personNames(supabase, listed.map((s) => s.person).filter((p): p is string => Boolean(p)), reps),
      rowsFor<{ id: string; full_name: string }>(listed.map((s) => s.prospect_id).filter((id): id is string => Boolean(id)), (part, from, to) =>
        supabase.from('prospects').select('id, full_name').in('id', part).order('id').range(from, to)
      ),
      rowsFor<{ id: string; full_name: string | null }>(listed.filter((s) => !s.prospect_id).map((s) => s.customer_id), (part, from, to) =>
        supabase.from('customers').select('id, full_name').in('id', part).order('id').range(from, to)
      ),
    ]);
    const prospectName = new Map(prospects.map((p) => [p.id, p.full_name]));
    const customerName = new Map(customers.map((c) => [c.id, c.full_name]));
    return NextResponse.json({
      days,
      counts,
      limited: sales.length > LISTED,
      testLeftOut: inPeriod.length - sales.length,
      sales: listed.map((s) => ({
        id: s.order_id,
        name: s.prospect_id ? prospectName.get(s.prospect_id) ?? 'Prospect' : greetingFirstName(customerName.get(s.customer_id), 'Customer'),
        from_prospect: Boolean(s.prospect_id),
        associate: s.person ? names.get(s.person) ?? 'Staff member' : 'No one',
        code: s.code,
        booked_on: texasDate(s.booked_at),
        pickup_date: s.pickup_date,
        status: s.status,
      })),
    });
  } catch (err: unknown) {
    return apiError('api/sales/conversions', err, 500);
  }
}
