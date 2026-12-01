import { publicActor, publicPhotographer } from '@/lib/order-labels';
import { NextResponse } from 'next/server';
import type { Order } from '@/types';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedCustomer } from '@/lib/supabase/auth-helpers';
import { checkRateLimitAsync, getClientIp } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api-errors';
import { summarizeMatchReady } from '@/lib/match-ready';
import { withSignedPhotoUrls } from '@/lib/storage';
import { amountOwed } from '@/lib/payment-recovery';
import { releaseOrderHold } from '@/lib/payment-capture';
import { assessLateCancel, applyLateCancelFee, lateCancelWarning, LATE_CANCEL_ORDER_FIELDS } from '@/lib/late-cancel';

/** Stages with an itemized ticket the tracking link shows (Part A) */
const TICKET_STAGES = ['weighed_itemized', 'in_cleaning', 'match_ready_check', 'out_for_delivery', 'delivered'];

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const clientIp = getClientIp(request);
  const rateCheck = await checkRateLimitAsync(`order_detail:${clientIp}`, 60, 60 * 1000);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: 'Too many order lookups from this network. Please wait a minute.' },
      { status: 429 }
    );
  }

  const { id } = await params;

  const isSupabaseConfigured =
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

  if (isSupabaseConfigured) {
    try {
      const supabase = createAdminClient();
      const { customer } = await getAuthenticatedCustomer(request);

      // Validate and sanitize identifier format (SEC-011)
      const cleanId = id.trim();
      if (!/^[a-zA-Z0-9_-]+$/.test(cleanId)) {
        return NextResponse.json(
          { error: 'Invalid order identifier format.' },
          { status: 400 }
        );
      }

      // Check if query is UUID or order_number format (e.g. F11-2026-XXXX)
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);

      // Public tracking links carry the unguessable order UUID; order numbers can be
      // guessed, so they only work for signed-in owners and staff (SEC-07)
      if (!customer && !isUUID) {
        return NextResponse.json(
          { error: 'Order not found. Please verify the order number or tracking link.' },
          { status: 404 }
        );
      }

      const query = supabase
        .from('orders')
        .select(`
          *,
          items:order_items(*),
          events:order_events(*),
          photos:garment_photos(*),
          checks:match_ready_checks(item),
          address:addresses(*)
        `);

      const { data: dbOrder, error } = isUUID
        ? await query.eq('id', cleanId).maybeSingle()
        : await query.or(`order_number.eq.${cleanId},id.eq.${cleanId}`).maybeSingle();

      if (!error && dbOrder) {
        // The Match-Ready Check, as the customer sees it (client 2026-10-14)
        const matchReadySummary = summarizeMatchReady(
          (dbOrder.checks || []) as Array<{ item: number }>,
          (dbOrder.photos || []) as Array<{ photo_type?: string }>,
          { exempt: dbOrder.match_ready_intake_exempt }
        );
        const matchReady = { ready: matchReadySummary.ready, passed: matchReadySummary.passed };
        // IDOR Enforcement:
        // Anyone signed in sees only their own orders, except the owner. Drivers and intake work from
        // their own screens, which carry no financials (client 2026-12-01)
        if (customer && customer.role !== 'admin') {
          if (dbOrder.customer_id && dbOrder.customer_id !== customer.id) {
            return NextResponse.json(
              { error: 'Forbidden. You do not have permission to view this order.' },
              { status: 403 }
            );
          }
        }

        // Public tracking (SMS/email links): return only what the tracking page shows (SEC-07).
        // Events, address, notes, promo code and payment data stay private. Once the order is
        // weighed and itemized, the link holder sees the itemized ticket the receipt points to
        // (owner decision 2026-10-07, Part A): lines and the amounts charged.
        if (!customer) {
          const trackingView = {
            id: dbOrder.id,
            order_number: dbOrder.order_number,
            status: dbOrder.status,
            order_type: dbOrder.order_type,
            express_tier: dbOrder.express_tier,
            pickup_date: dbOrder.pickup_date,
            pickup_window: dbOrder.pickup_window,
            delivery_date: dbOrder.delivery_date,
            delivery_window: dbOrder.delivery_window,
            created_at: dbOrder.created_at,
            updated_at: dbOrder.updated_at,
            // Payment Hold: the link holder can pay the amount due (PR-04). No other money data.
            payment_hold: dbOrder.payment_status === 'failed',
            total_approval: dbOrder.total_approval,
            ...(dbOrder.payment_status === 'failed' ? { amount_due: amountOwed(dbOrder) } : {}),
            // Card hold declined 2 days before pickup: the link holder can add a new card (Part A)
            ...(dbOrder.status === 'booked' && dbOrder.hold_status === 'declined'
              ? { card_needed: true, hold_amount: Number(dbOrder.hold_amount) || 0 }
              : {}),
            ...(TICKET_STAGES.includes(dbOrder.status)
              ? {
                  ticket: {
                    items: ((dbOrder.items || []) as Array<Record<string, unknown>>).map((item) => ({
                      id: item.id,
                      garment_type: item.garment_type,
                      quantity: item.quantity,
                      unit_price: item.unit_price,
                      subtotal: item.subtotal,
                      // Quotes the customer can approve or decline (Parts B-D)
                      quote_status: item.quote_status,
                      quoted_unit_price: item.quoted_unit_price,
                      // Alterations: the customer's own fit instruction
                      ...(item.service_type === 'alteration' ? { notes: item.notes } : {}),
                    })),
                    subtotal: dbOrder.subtotal,
                    express_surcharge: dbOrder.express_surcharge,
                    discount_amount: dbOrder.discount_amount,
                    // Zone 5 delivery fee (client 2026-10-07, 8C)
                    extended_reach_fee: dbOrder.extended_reach_fee,
                    environmental_fee: dbOrder.environmental_fee,
                    sales_tax: dbOrder.sales_tax,
                    total: dbOrder.total,
                  },
                }
              : {}),
            photos: ((dbOrder.photos || []) as Array<Record<string, unknown>>).map((photo) => ({
              id: photo.id,
              photo_type: photo.photo_type,
              photo_url: photo.photo_url,
              condition_notes: photo.condition_notes,
              captured_at: photo.captured_at,
            })),
            match_ready: matchReady,
          };
          return NextResponse.json(await withSignedPhotoUrls({ order: trackingView }));
        }

        // The owner's override reason is internal
        const { match_ready_override_reason, match_ready_override_by, ...customerOrder } = dbOrder;
        // A customer never receives staff names or account IDs
        const visibleOrder = customer.role === 'admin'
          ? { ...dbOrder, match_ready: matchReady }
          : {
              ...customerOrder,
              photos: ((customerOrder.photos || []) as Array<{ captured_by?: string | null }>).map((p) => ({ ...p, captured_by: publicPhotographer(p.captured_by || '') })),
              events: ((customerOrder.events || []) as Array<{ triggered_by?: string | null }>).map((e) => ({ ...e, triggered_by: publicActor(e.triggered_by || '') })),
              match_ready: matchReady,
            };
        void match_ready_override_reason;
        void match_ready_override_by;
        return NextResponse.json(await withSignedPhotoUrls({ order: visibleOrder }));
      }

      if (error) {
        console.error('Supabase get order detail database error:', error);
        return NextResponse.json({ error: 'Failed to retrieve order details.' }, { status: 500 });
      }

      // Order does not exist in database
      return NextResponse.json(
        { error: 'Order not found. Please verify the order number or tracking link.' },
        { status: 404 }
      );
    } catch (err) {
      console.error('Supabase get order detail error:', err);
      return NextResponse.json({ error: 'Internal server error retrieving order.' }, { status: 500 });
    }
  }

  // Sample orders are for local development only (PR-31)
  if (process.env.NODE_ENV === 'production') {
    console.error('[Orders] Supabase is not configured in production; refusing to serve sample orders.');
    return NextResponse.json({ error: 'Orders are temporarily unavailable. Please try again shortly.' }, { status: 503 });
  }

  // Mock comprehensive order for single order tracker view
  const order: Order = {
    id,
    customer_id: 'c0000000-0000-0000-0000-000000000001',
    address_id: 'a0000000-0000-0000-0000-000000000001',
    status: 'in_cleaning',
    order_type: 'mixed',
    pickup_date: '2026-08-19',
    pickup_window: 'morning',
    delivery_date: '2026-08-21',
    delivery_window: 'evening',
    weight_lbs: 18.5,
    subtotal: 97.38,
    express_tier: 'standard',
    promo_code: 'KICKOFF15',
    discount_amount: 14.61,
    total: 82.77,
    payment_id: 'sq_tok_4242',
    payment_status: 'charged',
    notes: 'Please hang the dress shirts, fold the rest.',
    created_at: '2026-08-19T08:15:00Z',
    updated_at: '2026-08-19T14:30:00Z',
    address: {
      id: 'a0000000-0000-0000-0000-000000000001',
      customer_id: 'c0000000-0000-0000-0000-000000000001',
      street: '4514 Travis St',
      unit: 'Apt 304',
      city: 'Dallas',
      state: 'TX',
      zip: '75205',
      lat: 32.825,
      lng: -96.795,
      is_default: true,
      delivery_notes: 'Leave on porch behind planter',
      zone_id: '11111111-1111-1111-1111-111111111104',
    },
    items: [
      {
        id: 'item_1',
        order_id: id,
        garment_type: 'suit_jacket',
        service_type: 'dry_clean',
        quantity: 2,
        unit_price: 14.99,
        subtotal: 29.98,
        notes: 'Navy wool suits',
      },
      {
        id: 'item_2',
        order_id: id,
        garment_type: 'pants_skirt',
        service_type: 'dry_clean',
        quantity: 2,
        unit_price: 8.99,
        subtotal: 17.98,
        notes: 'Matching suit trousers',
      },
      {
        id: 'item_3',
        order_id: id,
        garment_type: 'wash_fold',
        service_type: 'wash_fold',
        quantity: 1,
        unit_price: 3.00,
        subtotal: 55.50,
        notes: '18.5 lbs everyday laundry',
      },
    ],
    events: [
      {
        id: 'ev_1',
        order_id: id,
        status: 'booked',
        timestamp: '2026-08-18T19:20:00Z',
        note: 'Pickup scheduled for Aug 19 (7:30 - 10:00 AM)',
        triggered_by: 'system',
      },
      {
        id: 'ev_2',
        order_id: id,
        status: 'picked_up',
        timestamp: '2026-08-19T08:45:00Z',
        note: 'Driver picked up garments from front porch',
        triggered_by: 'Driver (Marcus T.)',
      },
      {
        id: 'ev_3',
        order_id: id,
        status: 'weighed_itemized',
        timestamp: '2026-08-19T10:15:00Z',
        note: 'Intake verified: 18.5 lbs Wash & Fold + 4 dry-clean pieces. Photos logged.',
        triggered_by: 'Intake Lead (Elena R.)',
      },
      {
        id: 'ev_4',
        order_id: id,
        status: 'in_cleaning',
        timestamp: '2026-08-19T14:30:00Z',
        note: 'Garments undergoing eco-friendly solvent cleaning & steam pressing',
        triggered_by: 'Plant Operations',
      },
    ],
    photos: [
      {
        id: 'photo_1',
        order_id: id,
        order_item_id: 'item_1',
        photo_type: 'intake',
        photo_url: 'https://images.unsplash.com/photo-1594938298603-c8148c4dae35?w=600&auto=format&fit=crop&q=80',
        condition_notes: 'Intake verified: No tears or missing buttons. Minor lapel creasing logged.',
        captured_by: 'Elena R.',
        captured_at: '2026-08-19T10:12:00Z',
      },
      {
        id: 'photo_2',
        order_id: id,
        order_item_id: 'item_3',
        photo_type: 'intake',
        photo_url: 'https://images.unsplash.com/photo-1582735689369-4fe89db7114c?w=600&auto=format&fit=crop&q=80',
        condition_notes: 'Weighed on calibrated scale: 18.5 lbs net.',
        captured_by: 'Elena R.',
        captured_at: '2026-08-19T10:14:00Z',
      },
    ],
  };

  return NextResponse.json({ order });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { action } = body;
    // The customer saw the late-cancel fee and confirmed (client 2026-10-08)
    const confirmLateFee = body.confirm_late_fee === true;

    if (action !== 'cancel') {
      return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }

    const { customer, user } = await getAuthenticatedCustomer(request);
    if (!user || !customer) {
      return NextResponse.json({ error: 'Unauthorized: Please log in to cancel this order.' }, { status: 401 });
    }

    const isSupabaseConfigured =
      Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      !process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('your-project');

    if (isSupabaseConfigured) {
      const supabase = createAdminClient();

      // Same identifier check as GET before the value is used in a filter string (SEC-20)
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
        return NextResponse.json({ error: 'Invalid order identifier format.' }, { status: 400 });
      }
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
      const query = supabase.from('orders').select(`${LATE_CANCEL_ORDER_FIELDS}, status, hold_payment_id, hold_status`);
      const { data: order, error } = isUUID
        ? await query.eq('id', id).maybeSingle()
        : await query.or(`order_number.eq.${id},id.eq.${id}`).maybeSingle();

      if (error || !order) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }

      // IDOR check: Only owner or admin can cancel
      if (order.customer_id !== customer.id && customer.role !== 'admin') {
        return NextResponse.json({ error: 'Forbidden: You can only cancel your own orders.' }, { status: 403 });
      }

      // Only allow cancellation if status is 'booked'
      if (order.status !== 'booked') {
        return NextResponse.json(
          { error: 'Pickups can only be cancelled before a driver is dispatched or pickup has occurred.' },
          { status: 400 }
        );
      }

      // Under 2 hours before the window: the customer is shown the fee and confirms first;
      // staff cancels never pay it (client 2026-10-08)
      const byStaff = customer.role === 'admin' && order.customer_id !== customer.id;
      const lateFee = byStaff ? ({ late: false } as const) : await assessLateCancel(supabase, order);
      if (lateFee.late && !confirmLateFee) {
        return NextResponse.json(
          { error: lateCancelWarning(lateFee), code: 'LATE_CANCEL_FEE', fee: lateFee.fee, waived: lateFee.waived },
          { status: 409 }
        );
      }

      // Update order status to 'cancelled'
      const { data: updatedOrder, error: updateErr } = await supabase
        .from('orders')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', order.id)
        .eq('status', 'booked')
        .select()
        .single();

      if (updateErr) {
        return apiError('api/orders/[id]', updateErr, 500);
      }

      // Record event
      await supabase.from('order_events').insert({
        order_id: order.id,
        status: 'cancelled',
        note: 'Pickup cancelled by customer.',
        triggered_by: customer.full_name || 'Customer',
        timestamp: new Date().toISOString(),
      });
      // Nothing is charged for a cancelled pickup: release the card hold (Part A)
      await releaseOrderHold(supabase, order, 'pickup cancelled by the customer');
      // A late cancel: the fee (or the waiver) instead
      const feeOutcome = await applyLateCancelFee(supabase, order, lateFee, customer.full_name || 'Customer');

      return NextResponse.json({
        success: true,
        order: updatedOrder,
        lateCancel: feeOutcome,
        message:
          feeOutcome.status === 'charged'
            ? `Pickup cancelled. The $${feeOutcome.fee.toFixed(2)} late-cancel fee was charged to your card.`
            : feeOutcome.status === 'declined'
              ? `Pickup cancelled. We couldn't charge the $${feeOutcome.fee.toFixed(2)} late-cancel fee; we'll be in touch.`
              : 'Pickup cancelled successfully.',
      });
    }

    // Mock mode response
    return NextResponse.json({
      success: true,
      order: { id, status: 'cancelled' },
      message: 'Pickup cancelled successfully.',
    });
  } catch (err: unknown) {
    return apiError('api/orders/[id]', err, 500);
  }
}
